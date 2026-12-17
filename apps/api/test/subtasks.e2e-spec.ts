import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, joinGroup, signInAdmin, type TestUser } from './helpers.js';

describe('Subtasks (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  let networker: TestUser;
  let networkId: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [requester, agent, networker] = await Promise.all([createUser(app, admin), createUser(app, admin, ['agent']), createUser(app, admin, ['agent'])]);
    networkId = await joinGroup(app, admin, 'Network Team', networker.id);
    await joinGroup(app, admin, 'Service Desk', agent.id);
  });

  afterAll(() => app?.close());

  /** An incident the agent is working. */
  async function workedIncident() {
    const { body } = await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'Office VPN keeps dropping', priority: 'P2' }).expect(201);
    const { body: groups } = await http().get('/api/groups').set('Cookie', admin).expect(200);
    const desk = groups.find((g: { name: string }) => g.name === 'Service Desk');
    await http().patch(`/api/tickets/${body.number}`).set('Cookie', agent.cookie).send({ assignedGroupId: desk.id }).expect(200);
    await http().post(`/api/tickets/${body.number}/transitions`).set('Cookie', agent.cookie).send({ to: 'in_progress' }).expect(200);
    return body.number as string;
  }

  it('adds a subtask for another group, numbered, noted on the parent and listed under it', async () => {
    const parent = await workedIncident();
    const { body: task } = await http()
      .post(`/api/tickets/${parent}/subtasks`)
      .set('Cookie', agent.cookie)
      .send({ title: 'Check the VPN concentrator', assignedGroupId: networkId })
      .expect(201);
    expect(task).toMatchObject({ number: expect.stringMatching(/^TASK\d{7}$/), status: 'open', priority: 'P2', group: { name: 'Network Team' }, parent: { number: parent } });

    const { body: related } = await http().get(`/api/subtasks?parent=${parent}`).set('Cookie', agent.cookie).expect(200);
    expect(related.items.map((t: { number: string }) => t.number)).toEqual([task.number]);
    const { body: all } = await http().get('/api/subtasks?group=mine').set('Cookie', networker.cookie).expect(200);
    expect(all.items.map((t: { number: string }) => t.number)).toContain(task.number);

    const { body: activity } = await http().get(`/api/tickets/${parent}/activity`).set('Cookie', agent.cookie).expect(200);
    expect(activity.map((a: { action: string }) => a.action)).toContain('subtask_added');
  });

  it('blocks resolving the parent until its subtasks are complete or cancelled', async () => {
    const parent = await workedIncident();
    const { body: task } = await http().post(`/api/tickets/${parent}/subtasks`).set('Cookie', agent.cookie).send({ title: 'Replace the router', assignedGroupId: networkId }).expect(201);
    const { body: ticket } = await http().get(`/api/tickets/${parent}`).set('Cookie', agent.cookie).expect(200);
    expect(ticket.openSubtasks).toEqual([task.number]);

    const blocked = await http().post(`/api/tickets/${parent}/transitions`).set('Cookie', agent.cookie).send({ to: 'resolved', note: 'Fixed' }).expect(409);
    expect(blocked.body.message).toContain(task.number);

    // The network engineer takes it by starting work, then completes it.
    const { body: started } = await http().post(`/api/subtasks/${task.number}/transitions`).set('Cookie', networker.cookie).send({ to: 'in_progress' }).expect(200);
    expect(started.assignee).toMatchObject({ id: networker.id });
    await http().post(`/api/subtasks/${task.number}/transitions`).set('Cookie', networker.cookie).send({ to: 'complete' }).expect(400);
    await http().post(`/api/subtasks/${task.number}/transitions`).set('Cookie', networker.cookie).send({ to: 'complete', note: 'Router swapped' }).expect(200);

    await http().post(`/api/tickets/${parent}/transitions`).set('Cookie', agent.cookie).send({ to: 'resolved', note: 'Fixed' }).expect(200);
    // Once the parent is resolved, its subtasks can't be reopened.
    const { body: done } = await http().get(`/api/subtasks/${task.number}`).set('Cookie', networker.cookie).expect(200);
    expect(done).toMatchObject({ status: 'complete', closeNote: 'Router swapped', allowedTransitions: [], canEdit: false });
  });

  it('assigns only members of the subtask’s group, and keeps subtasks from requesters', async () => {
    const parent = await workedIncident();
    await http().post(`/api/tickets/${parent}/subtasks`).set('Cookie', agent.cookie).send({ title: 'Check cabling', assignedGroupId: networkId, assigneeId: agent.id }).expect(400);
    const { body: task } = await http()
      .post(`/api/tickets/${parent}/subtasks`)
      .set('Cookie', agent.cookie)
      .send({ title: 'Check cabling', assignedGroupId: networkId, assigneeId: networker.id })
      .expect(201);
    expect(task.assignee).toMatchObject({ id: networker.id });

    await http().get('/api/subtasks').set('Cookie', requester.cookie).expect(403);
    await http().get(`/api/subtasks/${task.number}`).set('Cookie', requester.cookie).expect(404);
    await http().post(`/api/tickets/${parent}/subtasks`).set('Cookie', requester.cookie).send({ title: 'Do it now', assignedGroupId: networkId }).expect(403);
    const { body: ticket } = await http().get(`/api/tickets/${parent}`).set('Cookie', requester.cookie).expect(200);
    expect(ticket.canAddSubtask).toBe(false);
  });
});
