import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { SentEmailsRepository } from '../src/notifications/sent-emails.repository.js';
import { SlaService } from '../src/sla/sla.service.js';
import { createApp, createUser, deliverEmails, joinGroup, mailbox, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;

describe('Email notifications (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  let colleague: TestUser;
  let manager: TestUser;
  let networkId: string;
  const http = () => request(app.getHttpServer());
  /** Emails to one person, oldest first. */
  const inbox = (user: TestUser) => mailbox(app).filter({ to: user.email });

  beforeAll(async () => {
    app = await createApp();
    // Other files run with the outbox relay off, so their notifications pile up unsent in the test
    // database. They aren't under test here, and sending them all would outlast deliverEmails().
    await app.get<Db>(getDrizzleToken()).execute(sql`delete from nest_outbox.messages`);
    admin = await signInAdmin(app);
    [requester, agent, colleague, manager] = await Promise.all([
      createUser(app, admin),
      createUser(app, admin, ['agent']),
      createUser(app, admin, ['agent']),
      createUser(app, admin, ['manager']),
    ]);
    const groupId = await joinGroup(app, admin, 'Network Team', agent.id);
    await joinGroup(app, admin, 'Network Team', colleague.id);
    await http().patch(`/api/groups/${groupId}`).set('Cookie', admin).send({ managerId: manager.id }).expect(200);
    const { body: categories } = await http().get('/api/categories').set('Cookie', requester.cookie).expect(200);
    networkId = categories.find((c: { name: string }) => c.name === 'Network').id;
    // The setup's own notifications (new accounts, group changes).
    await deliverEmails(app);
  });

  afterAll(() => app?.close());

  const raise = async (title: string, priority = 'P3') =>
    (
      await http()
        .post('/api/tickets')
        .set('Cookie', requester.cookie)
        .send({ type: 'incident', title, priority, categoryId: networkId })
        .expect(201)
    ).body as { id: string; number: string };
  const move = (number: string, who: TestUser, to: string, note?: string) =>
    http().post(`/api/tickets/${number}/transitions`).set('Cookie', who.cookie).send({ to, note }).expect(200);
  const reply = (number: string, who: TestUser, body: string, internal = false) =>
    http().post(`/api/tickets/${number}/comments`).set('Cookie', who.cookie).send({ body, internal }).expect(201);

  it('confirms a new ticket to the requester and tells its group, with a link to it', async () => {
    const ticket = await raise('Wi-Fi keeps dropping');
    expect(inbox(requester)).toHaveLength(0); // nothing until the change has committed and been handed on
    await deliverEmails(app);

    const confirmation = mailbox(app).assertSent({ to: requester.email, subject: `[${ticket.number}] We've received your ticket: Wi-Fi keeps dropping` });
    expect(confirmation.text).toContain('is with Network Team');
    expect(confirmation.link('/tickets/').pathname).toBe(`/tickets/${ticket.number}`);
    for (const member of [agent, colleague]) {
      mailbox(app).assertSent({ to: member.email, subject: `[${ticket.number}] New in Network Team queue: Wi-Fi keeps dropping` });
    }
  });

  it('emails replies both ways, but never work notes or the author', async () => {
    const ticket = await raise('VPN refuses my password');
    await move(ticket.number, agent, 'in_progress'); // the agent takes it
    await deliverEmails(app);
    const before = { requester: inbox(requester).length, agent: inbox(agent).length };

    await reply(ticket.number, agent, 'Internal: checking the RADIUS logs', true);
    await reply(ticket.number, agent, 'Could you try again now?\nI reset your token.');
    await reply(ticket.number, requester, 'Still failing, sorry.');
    await deliverEmails(app);

    const toRequester = inbox(requester).slice(before.requester);
    expect(toRequester.map((m) => m.subject)).toEqual([`[${ticket.number}] New reply: VPN refuses my password`]);
    expect(toRequester[0].text).toContain('I reset your token.');
    expect(toRequester[0].text).not.toContain('RADIUS');
    const toAgent = inbox(agent).slice(before.agent);
    expect(toAgent).toHaveLength(1);
    expect(toAgent[0].text).toContain('Still failing, sorry.');
  });

  it('tells the requester when their ticket is resolved, and sends nobody their own change', async () => {
    const ticket = await raise('Printer offline');
    await move(ticket.number, agent, 'in_progress');
    await move(ticket.number, agent, 'resolved', 'Replaced the network cable');
    await deliverEmails(app);
    const resolved = mailbox(app).assertSent({ to: requester.email, subject: `[${ticket.number}] Resolved: Printer offline` });
    expect(resolved.text).toContain('Resolution: Replaced the network cable');

    const count = inbox(requester).length;
    await move(ticket.number, requester, 'closed'); // the requester closes it: nothing to tell them
    await deliverEmails(app);
    expect(inbox(requester)).toHaveLength(count);
  });

  it('emails a person who is assigned the ticket', async () => {
    const ticket = await raise('Switch port dead');
    await http().patch(`/api/tickets/${ticket.number}`).set('Cookie', agent.cookie).send({ assigneeId: colleague.id }).expect(200);
    await deliverEmails(app);
    const mail = mailbox(app).assertSent({ to: colleague.email, subject: `[${ticket.number}] Assigned to you: Switch port dead` });
    expect(mail.text).toContain(`${agent.name} assigned this P3 ticket to you`);
  });

  it('walks an approval chain by email, and tells the requester the outcome', async () => {
    const [first, second] = await Promise.all([createUser(app, admin, ['approver']), createUser(app, admin, ['approver'])]);
    const { body: item } = await http()
      .post('/api/catalog-items')
      .set('Cookie', admin)
      .send({ name: `Mail item ${Date.now()}`, requiresApproval: true, approverIds: [first.id, second.id] })
      .expect(201);
    const raiseRequest = async () =>
      (
        await http()
          .post('/api/tickets')
          .set('Cookie', requester.cookie)
          .send({ type: 'service_request', title: 'Second monitor', catalogItemId: item.id, categoryId: networkId })
          .expect(201)
      ).body as { number: string };
    const decide = (number: string, who: TestUser, decision: string, comment?: string) =>
      http().post(`/api/tickets/${number}/approvals`).set('Cookie', who.cookie).send({ decision, comment }).expect(200);

    const approved = await raiseRequest();
    await deliverEmails(app);
    mailbox(app).assertSent({ to: first.email, subject: `[${approved.number}] Approval needed: Second monitor` });
    expect(mailbox(app).find({ to: second.email })).toBeUndefined(); // not their turn yet
    expect(mailbox(app).assertSent({ to: requester.email, subject: /We've received/ }).text).toContain('waiting for approval');

    await decide(approved.number, first, 'approve');
    await deliverEmails(app);
    mailbox(app).assertSent({ to: second.email, subject: `[${approved.number}] Approval needed: Second monitor` });
    await decide(approved.number, second, 'approve');
    await deliverEmails(app);
    mailbox(app).assertSent({ to: requester.email, subject: `[${approved.number}] Approved: Second monitor` });

    const rejected = await raiseRequest();
    await decide(rejected.number, first, 'reject', 'Budget is frozen until April');
    await deliverEmails(app);
    const mail = mailbox(app).assertSent({ to: requester.email, subject: `[${rejected.number}] Rejected: Second monitor` });
    expect(mail.text).toContain('Reason: Budget is frozen until April');
    expect(mailbox(app).filter({ to: second.email, subject: new RegExp(rejected.number) })).toEqual([]);
  });

  it('escalates SLA warnings and breaches to the group manager', async () => {
    const ticket = await raise('Core switch down', 'P1');
    const created = Date.now();
    await app.get(SlaService).sweep(new Date(created + 13 * 60_000)); // 87% of the 15-minute response target
    await app.get(SlaService).sweep(new Date(created + 16 * 60_000)); // past it
    await deliverEmails(app);
    const subjects = inbox(manager)
      .map((m) => m.subject)
      .filter((s) => s.startsWith(`[${ticket.number}]`))
      .sort(); // the queue sends several emails at once, so they may arrive in either order
    expect(subjects).toEqual([
      expect.stringMatching(new RegExp(`^\\[${ticket.number}\\] At risk: first response due `)),
      `[${ticket.number}] SLA breached: first response`,
    ]);
  });

  it('sends each email once, however often its job runs', async () => {
    const sentEmails = app.get(SentEmailsRepository);
    const send = vi.fn().mockResolvedValue(undefined);
    const key = `test-${Date.now()}`;
    expect(await sentEmails.sendOnce(key, requester.id, send)).toBe('sent');
    expect(await sentEmails.sendOnce(key, requester.id, send)).toBe('already sent');
    expect(send).toHaveBeenCalledTimes(1);

    // A failed send gives the claim back, so the retry sends.
    const failing = vi.fn().mockRejectedValueOnce(new Error('421 try later')).mockResolvedValueOnce(undefined);
    await expect(sentEmails.sendOnce(`${key}-retry`, requester.id, failing)).rejects.toThrow('421');
    expect(await sentEmails.sendOnce(`${key}-retry`, requester.id, failing)).toBe('sent');
  });
});
