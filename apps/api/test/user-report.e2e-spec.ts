import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { createApp, createUser, deliverEmails, joinGroup, mailbox, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;

/** What a round of testing by users found wrong. */
describe('Faults from the user test report (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let sorter: TestUser;
  let manager: TestUser;
  let deskId: string;
  /** The test database is kept between runs. */
  const run = randomUUID().slice(0, 8);
  const empties = `Report ${run}: nobody here`;
  const http = () => request(app.getHttpServer());
  const as = (who: { cookie: string }) => ({
    get: async (path: string) => (await http().get(`/api${path}`).set('Cookie', who.cookie).expect(200)).body,
    post: (path: string, body: object) => http().post(`/api${path}`).set('Cookie', who.cookie).send(body),
    patch: (path: string, body: object) => http().patch(`/api${path}`).set('Cookie', who.cookie).send(body),
  });
  const boss = () => as({ cookie: admin });
  const raise = async (body: object) => (await as(requester).post('/tickets', { type: 'incident', title: 'No idea what this is', ...body }).expect(201)).body;
  const group = async (name: string, more: object = {}) => (await boss().post('/groups', { name, ...more }).expect(201)).body as { id: string };
  const named = async (name: string) => (await boss().get('/groups')).find((g: { name: string }) => g.name === name);

  beforeAll(async () => {
    app = await createApp();
    await app.get<Db>(getDrizzleToken()).execute(sql`delete from nest_outbox.messages`);
    admin = await signInAdmin(app);
    [requester, sorter, manager] = await Promise.all([createUser(app, admin), createUser(app, admin, ['agent']), createUser(app, admin, ['manager'])]);
    deskId = await joinGroup(app, admin, 'Service Desk', sorter.id);
    await deliverEmails(app);
  });
  afterAll(async () => {
    if (deskId) await boss().patch(`/groups/${deskId}`, { triage: true });
    await app?.close();
  });

  it('tells the group that sorts new tickets about one no rule routes', async () => {
    expect((await named('Service Desk')).triage).toBe(true);
    const ticket = await raise({});
    expect(ticket).toMatchObject({ status: 'new', group: null });
    await deliverEmails(app);
    mailbox(app).assertSent({ to: sorter.email, subject: `[${ticket.number}] To sort: No idea what this is` });
  });

  it('has one group that sorts, and falls back to managers when nobody is in it', async () => {
    const empty = await group(empties, { triage: true });
    expect((await named('Service Desk')).triage).toBe(false);
    const ticket = await raise({ title: 'Nobody sorts' });
    await deliverEmails(app);
    const subject = `[${ticket.number}] To sort: Nobody sorts`;
    mailbox(app).assertSent({ to: manager.email, subject });
    expect(mailbox(app).filter({ to: sorter.email }).some((m) => m.subject === subject)).toBe(false);
    await boss().patch(`/groups/${deskId}`, { triage: true }).expect(200);
    expect((await named(empties)).triage).toBe(false);

    // Routed to a group with nobody in it: whoever sorts hears of it, then its manager once it has one.
    const { body: category } = await boss().post('/categories', { name: `Report ${run}: empty queue`, defaultGroupId: empty.id }).expect(201);
    const first = await raise({ title: 'Empty queue', categoryId: category.id });
    await deliverEmails(app);
    mailbox(app).assertSent({ to: sorter.email, subject: `[${first.number}] New in ${empties} queue: Empty queue` });
    await boss().patch(`/groups/${empty.id}`, { managerId: manager.id }).expect(200);
    const second = await raise({ title: 'Managed queue', categoryId: category.id });
    await deliverEmails(app);
    mailbox(app).assertSent({ to: manager.email, subject: `[${second.number}] New in ${empties} queue: Managed queue` });

    // A manager's groups are those they manage too.
    const mine = await as(manager).get('/tickets?group=mine&pageSize=100');
    expect(mine.items.map((t: { number: string }) => t.number)).toEqual(expect.arrayContaining([first.number, second.number]));
  });

  it('finds articles and tickets with or without a hyphen', async () => {
    const slugs = async (q: string) => (await as(requester).get(`/kb/articles?q=${encodeURIComponent(q)}`)).map((a: { slug: string }) => a.slug);
    expect(await slugs('wifi')).toContain('wi-fi-or-vpn-will-not-connect');
    expect(await slugs('Wi-Fi')).toEqual(await slugs('wifi'));
    const ticket = await raise({ title: 'Wi-Fi is slow upstairs' });
    for (const q of ['wifi', 'wi-fi']) expect((await as(sorter).get(`/tickets?q=${q}&pageSize=100`)).items.map((t: { number: string }) => t.number)).toContain(ticket.number);
  });

  it('says an item needs approval only when someone can approve it', async () => {
    const approver = await createUser(app, admin, ['approver']);
    const add = async (name: string, approverIds: string[]) => (await boss().post('/catalog-items', { name, description: 'x', requiresApproval: !!approverIds.length, approverIds, formFields: [] }).expect(201)).body.id as string;
    const id = await add(`Report ${run}: approved item`, [approver.id]);
    const needs = async () => (await as(requester).get('/catalog-items')).find((i: { id: string }) => i.id === id).requiresApproval;
    expect(await needs()).toBe(true);
    await boss().patch(`/users/${approver.id}`, { active: false }).expect(200);
    expect(await needs()).toBe(false);
  });

  it('refuses a rule that gives records to someone who can’t have them', async () => {
    const rule = (actions: object) => ({
      name: `Report ${run}: hand over`, table: 'incidents', conditions: 'priority=P1', recipients: { people: [], userIds: [], groupIds: [], roles: [] },
      subject: '{{number}}', message: '', byEmail: false, inApp: false, repeatHours: null, tellExisting: false, active: false,
      actions: { groupId: null, assigneeId: null, priority: null, status: null, statusNote: '', fields: [], subtask: null, note: '', ...actions },
    });
    const post = (actions: object) => boss().post('/notification-rules', rule(actions));
    expect((await post({ assigneeId: requester.id }).expect(400)).body.message).toMatch(/can’t be assigned them/);
    expect((await post({ assigneeId: manager.id, groupId: deskId }).expect(400)).body.message).toMatch(/isn’t in the group/);
    await post({ assigneeId: sorter.id, groupId: deskId }).expect(201);
  });

  it('keeps the duplicate’s description when merging, and the desk’s own steps from the requester', async () => {
    const [kept, duplicate] = [await raise({ title: 'Printer jams' }), await raise({ title: 'Printer again', description: 'It smells of smoke.' })];
    await as(sorter).post(`/tickets/${duplicate.number}/merge`, { into: kept.number }).expect((r) => expect(r.status, JSON.stringify(r.body)).toBeLessThan(300));
    const comments = await as(requester).get(`/tickets/${kept.number}/comments`);
    expect(comments[0]).toMatchObject({ body: 'It smells of smoke.', author: { id: requester.id } });
    const seen = async (who: TestUser) => (await as(who).get(`/tickets/${kept.number}/activity`)).map((a: { action: string }) => a.action);
    expect(await seen(sorter)).toContain('merged');
    expect(await seen(requester)).not.toContain('merged');
  });

  it('says in the first email whose workspace the account is in', async () => {
    const { body: person } = await boss().post('/users', { name: 'New Starter', email: `starter-${run}@example.test`, roles: ['requester'] }).expect(201);
    await expect.poll(() => mailbox(app).filter({ to: person.email }).length).toBe(1);
    const { name } = await boss().get('/organisation');
    expect(mailbox(app).filter({ to: person.email })[0].subject).toBe(`Your FlowDesk account at ${name}`);
  });
});
