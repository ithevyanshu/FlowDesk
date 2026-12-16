import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { addBusinessMinutes } from '../src/sla/business-time.js';
import { SlaService } from '../src/sla/sla.service.js';
import { createApp, createUser, joinGroup, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;
type Sla = { kind: 'response' | 'resolution'; state: string; dueAt: string; targetMinutes: number; minutesLeft: number | null };

const MINUTE = 60_000;
const ist = {
  timeZone: 'Asia/Kolkata',
  workingHours: [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '18:00' })),
  holidays: new Set<string>(),
};

describe('SLA timers, pause and escalation (e2e)', () => {
  let app: INestApplication<App>;
  let sla: SlaService;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  let manager: TestUser;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    sla = app.get(SlaService);
    admin = await signInAdmin(app);
    [requester, agent, manager] = await Promise.all([
      createUser(app, admin),
      createUser(app, admin, ['agent']),
      createUser(app, admin, ['manager']),
    ]);
    const groupId = await joinGroup(app, admin, 'Network Team', agent.id);
    await http().patch(`/api/groups/${groupId}`).set('Cookie', admin).send({ managerId: manager.id }).expect(200);
  });

  afterAll(() => app?.close());

  const network = async () =>
    ((await http().get('/api/categories').set('Cookie', requester.cookie).expect(200)).body as { id: string; name: string }[]).find(
      (c) => c.name === 'Network',
    )!.id;
  const raise = async (priority: string, extra: object = {}) =>
    (
      await http()
        .post('/api/tickets')
        .set('Cookie', requester.cookie)
        .send({ type: 'incident', title: `SLA ${priority}`, priority, categoryId: await network(), ...extra })
        .expect(201)
    ).body as { id: string; number: string; createdAt: string; slas: Sla[] };
  const get = async (number: string) =>
    (await http().get(`/api/tickets/${number}`).set('Cookie', agent.cookie).expect(200)).body as { status: string; slas: Sla[] };
  const clock = (t: { slas: Sla[] }, kind: Sla['kind']) => t.slas.find((s) => s.kind === kind)!;
  const move = (number: string, to: string, note?: string, who = agent) =>
    http().post(`/api/tickets/${number}/transitions`).set('Cookie', who.cookie).send({ to, note }).expect(200);
  const actions = async (number: string) =>
    ((await http().get(`/api/tickets/${number}/activity`).set('Cookie', agent.cookie).expect(200)).body as {
      action: string;
      actor: unknown;
      changes: Record<string, { to: unknown }>;
    }[]).filter((a) => a.action.startsWith('sla_'));

  it('starts both clocks on 24x7 time for a P1, then warns at 80% and escalates the breach to the group manager', async () => {
    const ticket = await raise('P1');
    const created = new Date(ticket.createdAt).getTime();
    expect(new Date(clock(ticket, 'response').dueAt).getTime() - created).toBeCloseTo(15 * MINUTE, -3);
    expect(new Date(clock(ticket, 'resolution').dueAt).getTime() - created).toBeCloseTo(240 * MINUTE, -3);
    expect(clock(ticket, 'response').state).toBe('on_track');

    await sla.sweep(new Date(created + 11 * MINUTE)); // 73%: nothing yet
    expect(await actions(ticket.number)).toEqual([]);
    await sla.sweep(new Date(created + 13 * MINUTE)); // 87%
    await sla.sweep(new Date(created + 13 * MINUTE)); // a second run changes nothing
    await sla.sweep(new Date(created + 16 * MINUTE)); // past due
    const events = await actions(ticket.number);
    expect(events.map((e) => [e.action, e.changes.sla.to, e.changes.escalatedTo?.to])).toEqual([
      ['sla_warning', 'response', manager.name],
      ['sla_breached', 'response', manager.name],
    ]);
    expect(events.every((e) => e.actor === null)).toBe(true);
  });

  it('stops the response clock at the first response, and records whether it was met', async () => {
    const ticket = await raise('P2');
    await move(ticket.number, 'in_progress');
    const after = await get(ticket.number);
    expect(clock(after, 'response')).toMatchObject({ state: 'met', minutesLeft: null });
    expect(clock(after, 'resolution').state).toBe('on_track');
  });

  it('pauses the resolution clock on hold, and resumes it with the time that was left', async () => {
    const ticket = await raise('P2');
    await move(ticket.number, 'in_progress');
    const dueBefore = new Date(clock(await get(ticket.number), 'resolution').dueAt).getTime();
    await move(ticket.number, 'on_hold', 'Waiting for the ISP');
    const held = await get(ticket.number);
    expect(clock(held, 'resolution').state).toBe('paused');

    // While paused, nothing warns or breaches, however long it waits.
    await sla.sweep(new Date(Date.now() + 30 * 24 * 60 * MINUTE));
    expect((await actions(ticket.number)).filter((e) => e.changes.sla.to === 'resolution')).toEqual([]);

    await new Promise((r) => setTimeout(r, 1100));
    await move(ticket.number, 'in_progress');
    const resumed = clock(await get(ticket.number), 'resolution');
    expect(resumed.state).toBe('on_track');
    // Pushed out by the pause (about a second), never earlier.
    expect(new Date(resumed.dueAt).getTime()).toBeGreaterThanOrEqual(dueBefore + 1000);
    expect(new Date(resumed.dueAt).getTime()).toBeLessThan(dueBefore + 10_000);
  });

  it('runs P3 clocks on IST business hours', async () => {
    const ticket = await raise('P3');
    const created = new Date(ticket.createdAt);
    expect(new Date(clock(ticket, 'resolution').dueAt).toISOString()).toBe(addBusinessMinutes(created, 3 * 9 * 60, ist).toISOString());
    expect(new Date(clock(ticket, 'response').dueAt).toISOString()).toBe(addBusinessMinutes(created, 4 * 60, ist).toISOString());
    expect(clock(ticket, 'resolution').targetMinutes).toBe(1620);
  });

  it('recalculates the clocks when the priority changes, keeping the time already used', async () => {
    const ticket = await raise('P4');
    const { body } = await http().patch(`/api/tickets/${ticket.number}`).set('Cookie', agent.cookie).send({ priority: 'P1' }).expect(200);
    const resolution = clock(body, 'resolution');
    expect(resolution.targetMinutes).toBe(240);
    // P1 is 24x7: due about 4 hours from now (a few seconds were used).
    const fromNow = new Date(resolution.dueAt).getTime() - Date.now();
    expect(fromNow).toBeGreaterThan(239 * MINUTE);
    expect(fromNow).toBeLessThanOrEqual(240 * MINUTE);
  });

  it('starts no clocks while a request waits for approval, and starts them once it is approved', async () => {
    const approver = await createUser(app, admin, ['approver']);
    const { body: item } = await http()
      .post('/api/catalog-items')
      .set('Cookie', admin)
      .send({ name: `SLA item ${Date.now()}`, requiresApproval: true, approverIds: [approver.id], defaultPriority: 'P2' })
      .expect(201);
    const { body: ticket } = await http()
      .post('/api/tickets')
      .set('Cookie', requester.cookie)
      .send({ type: 'service_request', title: 'Needs approval', catalogItemId: item.id, categoryId: await network() })
      .expect(201);
    expect(ticket.slas).toEqual([]);
    await http().post(`/api/tickets/${ticket.number}/approvals`).set('Cookie', approver.cookie).send({ decision: 'approve' }).expect(200);
    expect((await get(ticket.number)).slas.map((s) => s.kind)).toEqual(['response', 'resolution']);
  });

  it('closes resolved tickets after three days without a reply from the requester', async () => {
    const quiet = await raise('P3');
    const chatty = await raise('P3');
    for (const t of [quiet, chatty]) {
      await move(t.number, 'in_progress');
      await move(t.number, 'resolved', 'Router restarted');
    }
    await new Promise((r) => setTimeout(r, 20));
    const { body: reply } = await http()
      .post(`/api/tickets/${chatty.number}/comments`)
      .set('Cookie', requester.cookie)
      .send({ body: 'Still checking, give me a day' })
      .expect(201);

    // Three days after the reply, less a moment: the quiet ticket is due to close, the chatty one isn't.
    await sla.sweep(new Date(new Date(reply.createdAt).getTime() + 3 * 24 * 60 * MINUTE - 1));
    expect((await get(quiet.number)).status).toBe('closed');
    expect((await get(chatty.number)).status).toBe('resolved');

    const { body: activity } = await http().get(`/api/tickets/${quiet.number}/activity`).set('Cookie', agent.cookie).expect(200);
    expect(activity.at(-1)).toMatchObject({
      action: 'status_changed',
      actor: null,
      changes: { status: { from: 'resolved', to: 'closed' } },
    });
    // Closed: every clock stopped, and the resolution clock counted only until it was resolved.
    expect((await get(quiet.number)).slas.every((s) => s.minutesLeft === null)).toBe(true);
  });

  it('shows the resolution clock in the ticket list', async () => {
    const ticket = await raise('P1');
    const { body } = await http().get('/api/tickets').query({ q: ticket.number }).set('Cookie', agent.cookie).expect(200);
    expect(body.items[0].sla).toMatchObject({ state: 'on_track' });
    expect(new Date(body.items[0].sla.dueAt).getTime()).toBe(new Date(clock(ticket, 'resolution').dueAt).getTime());
  });
});
