import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;

describe('Ticket workflow and audit trail (e2e)', () => {
  let app: INestApplication<App>;
  let requester: TestUser;
  let agent: TestUser;
  let otherRequester: TestUser;
  let groupId: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    const admin = await signInAdmin(app);
    [requester, agent, otherRequester] = await Promise.all([
      createUser(app, admin),
      createUser(app, admin, ['agent']),
      createUser(app, admin),
    ]);
    const { body: groups } = await http().get('/api/groups').set('Cookie', agent.cookie).expect(200);
    groupId = groups.find((g: { name: string }) => g.name === 'Service Desk').id;
  });

  afterAll(() => app?.close());

  const raise = async () =>
    (await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'VPN drops every hour' }).expect(201))
      .body as { id: string; number: string };
  const move = (who: TestUser, number: string, to: string, note?: string) =>
    http().post(`/api/tickets/${number}/transitions`).set('Cookie', who.cookie).send({ to, note });
  const patch = (who: TestUser, number: string, body: object) =>
    http().patch(`/api/tickets/${number}`).set('Cookie', who.cookie).send(body);

  it('takes an incident from New to Closed and records every step', async () => {
    const { number } = await raise();

    // New -> Assigned by assigning a group.
    let res = await patch(agent, number, { assignedGroupId: groupId, priority: 'P2' }).expect(200);
    expect(res.body).toMatchObject({ status: 'assigned', priority: 'P2', group: { name: 'Service Desk' } });

    // Assigned -> In progress: the agent takes it and the first response is recorded.
    res = await move(agent, number, 'in_progress').expect(200);
    expect(res.body).toMatchObject({ status: 'in_progress', assignee: { id: agent.id } });
    expect(res.body.firstRespondedAt).toBeTruthy();

    // On hold needs a reason; resuming clears it.
    await move(agent, number, 'on_hold').expect(400);
    res = await move(agent, number, 'on_hold', 'Waiting for ISP').expect(200);
    expect(res.body).toMatchObject({ status: 'on_hold', onHoldReason: 'Waiting for ISP' });
    res = await move(agent, number, 'in_progress').expect(200);
    expect(res.body.onHoldReason).toBeNull();

    // Resolved needs a resolution note.
    await move(agent, number, 'resolved', ' ').expect(400);
    res = await move(agent, number, 'resolved', 'Router firmware updated').expect(200);
    expect(res.body).toMatchObject({ status: 'resolved', resolutionNote: 'Router firmware updated' });
    expect(res.body.resolvedAt).toBeTruthy();

    // The requester sees Close and Reopen; the agent sees nothing.
    const asRequester = await http().get(`/api/tickets/${number}`).set('Cookie', requester.cookie).expect(200);
    expect(asRequester.body.allowedTransitions).toEqual([{ to: 'closed' }, { to: 'in_progress', requires: 'comment' }]);
    expect(asRequester.body.canEdit).toBe(false);
    await move(agent, number, 'closed').expect(403);

    res = await move(requester, number, 'closed').expect(200);
    expect(res.body.status).toBe('closed');
    expect(res.body.closedAt).toBeTruthy();
    await move(requester, number, 'in_progress', 'again').expect(400); // nothing leaves Closed
    await patch(agent, number, { priority: 'P4' }).expect(403); // closed tickets are read-only

    const { body: activity } = await http().get(`/api/tickets/${number}/activity`).set('Cookie', requester.cookie).expect(200);
    expect(
      activity.map((a: { action: string; changes: Record<string, { to: string }> | null }) =>
        [a.action, a.changes?.status?.to ?? Object.keys(a.changes ?? {}).sort().join(',')].join(':'),
      ),
    ).toEqual([
      'created:',
      'updated:group,priority',
      'status_changed:assigned',
      'updated:assignee',
      'status_changed:in_progress',
      'status_changed:on_hold',
      'status_changed:in_progress',
      'status_changed:resolved',
      'status_changed:closed',
    ]);
    expect(activity[1]).toMatchObject({
      actor: { id: agent.id },
      changes: { priority: { from: 'P3', to: 'P2' }, group: { from: null, to: 'Service Desk' } },
    });
    expect(activity[5].changes).toMatchObject({ reason: { to: 'Waiting for ISP' } });
    expect(activity[7].changes).toMatchObject({ resolution: { to: 'Router firmware updated' } });
  });

  it('lets the requester reopen a resolved ticket with a comment', async () => {
    const { number } = await raise();
    await patch(agent, number, { assigneeId: agent.id }).expect(200);
    await move(agent, number, 'in_progress').expect(200);
    await move(agent, number, 'resolved', 'Restarted client').expect(200);

    await move(requester, number, 'in_progress').expect(400);
    await move(otherRequester, number, 'in_progress', 'Not mine').expect(404);
    const res = await move(requester, number, 'in_progress', 'Still dropping').expect(200);
    expect(res.body).toMatchObject({ status: 'in_progress', resolutionNote: null, resolvedAt: null });
  });

  it('only lets staff edit, and only to valid values', async () => {
    const { number } = await raise();
    await patch(requester, number, { priority: 'P1' }).expect(403);
    await move(requester, number, 'in_progress').expect(400); // New cannot start before assignment
    await patch(agent, number, { assigneeId: requester.id }).expect(400); // not an agent
    await patch(agent, number, { assignedGroupId: crypto.randomUUID() }).expect(400);
    await patch(agent, number, { status: 'closed' }).expect(400); // status changes go through transitions

    // A no-op edit changes nothing and records nothing.
    const before = await http().get(`/api/tickets/${number}/activity`).set('Cookie', agent.cookie).expect(200);
    await patch(agent, number, { priority: 'P3' }).expect(200);
    const after = await http().get(`/api/tickets/${number}/activity`).set('Cookie', agent.cookie).expect(200);
    expect(after.body).toHaveLength(before.body.length);
  });

  it('lets only one of two racing changes win', async () => {
    const { number } = await raise();
    await patch(agent, number, { assignedGroupId: groupId }).expect(200);
    const results = await Promise.all([move(agent, number, 'in_progress'), move(agent, number, 'in_progress')]);
    // The loser gets 409 if it read the old status, or 400 if it arrived after the winner committed.
    const statuses = results.map((r) => r.status).sort((x, y) => x - y);
    expect(statuses[0]).toBe(200);
    expect([400, 409]).toContain(statuses[1]);
    const { body } = await http().get(`/api/tickets/${number}/activity`).set('Cookie', agent.cookie).expect(200);
    expect(body.filter((a: { changes: { status?: { to: string } } | null }) => a.changes?.status?.to === 'in_progress')).toHaveLength(1);
  });
});
