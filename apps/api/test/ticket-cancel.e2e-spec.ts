import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { createApp, createUser, deliverEmails, joinGroup, mailbox, signInAdmin, type TestUser } from './helpers.js';

describe('Cancelling your own ticket (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let ana: TestUser;
  let ben: TestUser;
  let agent: TestUser;
  let helper: TestUser;
  let approver: TestUser;
  let second: TestUser;
  let groupId: string;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, cookie: string) => http().post(`/api${path}`).set('Cookie', cookie).send(body);
  const get = async (path: string, cookie: string) => (await http().get(`/api${path}`).set('Cookie', cookie).expect(200)).body;
  const patch = (path: string, body: object, cookie: string) => http().patch(`/api${path}`).set('Cookie', cookie).send(body).expect(200);
  const raise = async (title: string, body: object = {}): Promise<{ id: string; number: string; status: string }> => (await post('/tickets', { type: 'incident', title, ...body }, ana.cookie).expect(201)).body;
  const cancel = (number: string, who = ana, body: object = {}) => post(`/tickets/${number}/cancel`, body, who.cookie);
  const move = (number: string, to: string, who: TestUser, note?: string) => post(`/tickets/${number}/transitions`, { to, note }, who.cookie);
  const subjects = (who: TestUser) => mailbox(app).filter({ to: who.email }).map((m) => m.subject);

  beforeAll(async () => {
    app = await createApp();
    await app.get<Db>(getDrizzleToken()).execute(sql`delete from nest_outbox.messages`);
    admin = await signInAdmin(app);
    [ana, ben, agent, helper, approver, second] = await Promise.all([
      createUser(app, admin),
      createUser(app, admin),
      createUser(app, admin, ['agent']),
      createUser(app, admin, ['agent']),
      createUser(app, admin, ['approver']),
      createUser(app, admin, ['approver']),
    ]);
    groupId = await joinGroup(app, admin, 'Service Desk', agent.id);
    await joinGroup(app, admin, 'Service Desk', helper.id);
  });
  afterAll(() => app?.close());

  it('stops the work, its subtasks and clocks, and tells whoever had it', async () => {
    const { number } = await raise('Laptop fan is loud');
    await patch(`/tickets/${number}`, { assignedGroupId: groupId, assigneeId: agent.id }, agent.cookie);
    await move(number, 'in_progress', agent).expect(200);
    const { body: task } = await post(`/tickets/${number}/subtasks`, { title: 'Order a fan', assignedGroupId: groupId, assigneeId: helper.id }, agent.cookie).expect(201);
    await post(`/tickets/${number}/affected`, { userId: ben.id }, agent.cookie).expect(200);
    await move(number, 'on_hold', agent, 'Waiting for the part').expect(200);
    await deliverEmails(app);
    mailbox(app).clear();

    expect((await get(`/tickets/${number}`, ana.cookie)).canCancel).toBe(true);
    const { body: ticket } = await cancel(number, ana, { reason: '  It went quiet  ' }).expect(200);
    expect(ticket).toMatchObject({ status: 'closed', resolvedAt: null, onHoldReason: null, resolutionNote: 'Cancelled by the requester: It went quiet', canCancel: false, canComment: false, allowedTransitions: [], openSubtasks: [] });
    expect(ticket.closedAt).toBeTruthy();
    expect(ticket.slas.length).toBeGreaterThan(0);
    expect(ticket.slas.every((s: { stoppedAt: string | null }) => s.stoppedAt)).toBe(true);
    expect(await get(`/subtasks/${task.number}`, agent.cookie)).toMatchObject({ status: 'cancelled', closeNote: `${number} was cancelled by its requester` });

    // The desk sees the subtask go; the requester sees only that they cancelled.
    const actions = async (who: TestUser) => (await get(`/tickets/${number}/activity`, who.cookie)).map((a: { action: string }) => a.action);
    expect(await actions(agent)).toEqual(expect.arrayContaining(['cancelled', 'subtask_closed']));
    expect(await actions(ana)).toContain('cancelled');
    expect(await actions(ana)).not.toContain('subtask_closed');

    await deliverEmails(app);
    const subject = `[${number}] Cancelled: Laptop fan is loud`;
    for (const who of [agent, helper, ben]) expect(subjects(who)).toEqual([subject]);
    expect(subjects(ana)).toEqual([]);
    expect(mailbox(app).filter({ to: agent.email })[0].html).toContain('It went quiet');
    expect(mailbox(app).filter({ to: ben.email })[0].html).toContain('affects you');

    // For good.
    await cancel(number).expect(409);
    await move(number, 'in_progress', ana, 'Again').expect(400);
  });

  it('withdraws a request from its approvers, and tells only the one whose turn it is', async () => {
    const { body: item } = await post('/catalog-items', { name: `Badge ${randomUUID().slice(0, 8)}`, fulfilmentGroupId: groupId, requiresApproval: true, approverIds: [approver.id, second.id], formFields: [] }, admin).expect(201);
    const request = await raise('New badge', { type: 'service_request', catalogItemId: item.id });
    expect(request.status).toBe('pending_approval');
    await deliverEmails(app);
    mailbox(app).clear();

    expect((await cancel(request.number).expect(200)).body).toMatchObject({ status: 'closed', resolutionNote: 'Cancelled by the requester' });
    const { steps } = await get(`/tickets/${request.number}/approvals`, ana.cookie);
    expect(steps.map((s: { state: string }) => s.state)).toEqual(['skipped', 'skipped']);
    expect((await get('/approvals', approver.cookie)).some((a: { ticket: { number: string } | null }) => a.ticket?.number === request.number)).toBe(false);
    await post(`/tickets/${request.number}/approvals`, { decision: 'approve' }, approver.cookie).expect(409);
    await deliverEmails(app);
    expect(subjects(approver)).toEqual([`[${request.number}] Cancelled: New badge`]);
    expect(subjects(second)).toEqual([]);
  });

  it('is for whoever raised it, until it is resolved', async () => {
    const { number } = await raise('Screen flickers');
    await cancel(number, ben).expect(404);
    expect((await get(`/tickets/${number}`, agent.cookie)).canCancel).toBe(false);
    await cancel(number, agent).expect(403);
    await patch(`/tickets/${number}`, { assignedGroupId: groupId }, agent.cookie);
    await post(`/tickets/${number}/affected`, { userId: ben.id }, agent.cookie).expect(200);
    await cancel(number, ben).expect(403);
    // Closing isn't cancelling: something that closes tickets can't call one off.
    await move(number, 'closed', ana).expect(400);
    await cancel(number, ana, { reason: 'x'.repeat(2001) }).expect(400);

    await move(number, 'in_progress', agent).expect(200);
    await move(number, 'resolved', agent, 'New cable').expect(200);
    expect((await get(`/tickets/${number}`, ana.cookie)).canCancel).toBe(false);
    expect((await cancel(number).expect(409)).body.message).toContain('close it instead');
  });

  it('goes through once when two requests race', async () => {
    const { number } = await raise('Twice');
    const codes = (await Promise.all([cancel(number), cancel(number)])).map((r) => r.status).sort();
    expect(codes).toEqual([200, 409]);
    expect((await get(`/tickets/${number}/activity`, ana.cookie)).filter((a: { action: string }) => a.action === 'cancelled')).toHaveLength(1);
  });
});
