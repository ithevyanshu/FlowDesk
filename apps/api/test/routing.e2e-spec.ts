import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, joinGroup, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;

describe('Assignment groups and auto-routing (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let desktopAgent: TestUser;
  let networkAgent: TestUser;
  let desktopId: string;
  let networkId: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [requester, desktopAgent, networkAgent] = await Promise.all([
      createUser(app, admin),
      createUser(app, admin, ['agent']),
      createUser(app, admin, ['agent']),
    ]);
    desktopId = await joinGroup(app, admin, 'Desktop Support', desktopAgent.id);
    networkId = await joinGroup(app, admin, 'Network Team', networkAgent.id);
  });

  afterAll(() => app?.close());

  const categoryId = async (name: string) => {
    const { body } = await http().get('/api/categories').set('Cookie', requester.cookie).expect(200);
    return body.find((c: { name: string }) => c.name === name).id as string;
  };
  const raise = async (body: object) =>
    (await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'Routing test', ...body }).expect(201))
      .body;

  it('routes a new incident to its category group, recorded as a system action', async () => {
    const ticket = await raise({ categoryId: await categoryId('Network') });
    expect(ticket).toMatchObject({ status: 'assigned', group: { name: 'Network Team' }, assignee: null });

    const { body: activity } = await http().get(`/api/tickets/${ticket.number}/activity`).set('Cookie', requester.cookie).expect(200);
    expect(activity[1]).toMatchObject({
      action: 'routed',
      actor: null,
      changes: { group: { to: 'Network Team' }, status: { from: 'new', to: 'assigned' } },
    });
  });

  it('routes a request without approval to the catalog item fulfilment group', async () => {
    const { body: items } = await http().get('/api/catalog-items').set('Cookie', requester.cookie).expect(200);
    const reset = items.find((i: { name: string }) => i.name === 'Password reset');
    const laptop = items.find((i: { name: string }) => i.name === 'New laptop');

    const routed = await raise({ type: 'service_request', catalogItemId: reset.id, formData: { system: 'VPN' } });
    expect(routed).toMatchObject({ status: 'assigned', group: { name: 'Service Desk' } });

    // Needs approval but names no approver: approved automatically, then routed.
    const auto = await raise({ type: 'service_request', catalogItemId: laptop.id, formData: { model: 'Standard', justification: 'x' } });
    expect(auto).toMatchObject({ status: 'assigned', group: { name: 'Desktop Support' } });
  });

  it('leaves uncategorised tickets New, and routes them when triaged into a category', async () => {
    const ticket = await raise({});
    expect(ticket).toMatchObject({ status: 'new', group: null });

    const { body } = await http()
      .patch(`/api/tickets/${ticket.number}`)
      .set('Cookie', desktopAgent.cookie)
      .send({ categoryId: await categoryId('Hardware') })
      .expect(200);
    expect(body).toMatchObject({ status: 'assigned', category: { name: 'Hardware' }, group: { name: 'Desktop Support' } });
  });

  it('only assigns people who belong to the ticket group, and unassigns on a group move', async () => {
    const ticket = await raise({ categoryId: await categoryId('Hardware') });
    const patch = (body: object) => http().patch(`/api/tickets/${ticket.number}`).set('Cookie', desktopAgent.cookie).send(body);

    const refused = await patch({ assigneeId: networkAgent.id }).expect(400);
    expect(refused.body.message).toMatch(/not a member of Desktop Support/);
    await patch({ assigneeId: desktopAgent.id }).expect(200);

    // Moving to Network Team: the Desktop agent isn't a member, so the person is cleared.
    const { body } = await patch({ assignedGroupId: networkId }).expect(200);
    expect(body).toMatchObject({ group: { name: 'Network Team' }, assignee: null });
    // Moving and assigning a member in one change works.
    const both = await patch({ assignedGroupId: desktopId, assigneeId: desktopAgent.id }).expect(200);
    expect(both.body).toMatchObject({ group: { name: 'Desktop Support' }, assignee: { id: desktopAgent.id } });
  });

  it("lists a group's queue for its members", async () => {
    const ticket = await raise({ categoryId: await categoryId('Network') });
    const queue = await http()
      .get('/api/tickets')
      .query({ group: 'mine', assignee: 'none', pageSize: 100 })
      .set('Cookie', networkAgent.cookie)
      .expect(200);
    expect(queue.body.items.map((t: { id: string }) => t.id)).toContain(ticket.id);
    expect(queue.body.items.every((t: { groupName: string }) => t.groupName === 'Network Team')).toBe(true);

    const other = await http().get('/api/tickets').query({ group: 'mine', pageSize: 100 }).set('Cookie', desktopAgent.cookie).expect(200);
    expect(other.body.items.map((t: { id: string }) => t.id)).not.toContain(ticket.id);
  });

  it('lets only group members take a ticket by starting work', async () => {
    const ticket = await raise({ categoryId: await categoryId('Network') });
    const res = await http().post(`/api/tickets/${ticket.number}/transitions`).set('Cookie', desktopAgent.cookie).send({ to: 'in_progress' }).expect(200);
    expect(res.body.assignee).toBeNull(); // not a Network Team member, so not self-assigned
  });

  it('lets admins manage groups and category routing, and nobody else', async () => {
    const name = `Group ${randomUUID().slice(0, 8)}`;
    await http().post('/api/groups').set('Cookie', desktopAgent.cookie).send({ name }).expect(403);
    await http().get('/api/groups').set('Cookie', requester.cookie).expect(403);
    await http().get('/api/categories?all=true').set('Cookie', desktopAgent.cookie).expect(403);

    const { body: group } = await http().post('/api/groups').set('Cookie', admin).send({ name, managerId: networkAgent.id }).expect(201);
    await http().post('/api/groups').set('Cookie', admin).send({ name }).expect(409);
    await http().put(`/api/groups/${group.id}/members/${requester.id}`).set('Cookie', admin).expect(400); // requesters can't be members
    await http().put(`/api/groups/${group.id}/members/${networkAgent.id}`).set('Cookie', admin).expect(204);

    // Route a new category to the new group, then raise a ticket in it.
    const { body: category } = await http()
      .post('/api/categories')
      .set('Cookie', admin)
      .send({ name: `Category ${randomUUID().slice(0, 8)}`, defaultGroupId: group.id })
      .expect(201);
    const ticket = await raise({ categoryId: category.id });
    expect(ticket.group).toMatchObject({ id: group.id });

    // Deactivated categories disappear from the form but admins still see them.
    await http().patch(`/api/categories/${category.id}`).set('Cookie', admin).send({ active: false }).expect(200);
    const visible = await http().get('/api/categories').set('Cookie', requester.cookie).expect(200);
    expect(visible.body.map((c: { id: string }) => c.id)).not.toContain(category.id);
    const all = await http().get('/api/categories?all=true').set('Cookie', admin).expect(200);
    expect(all.body.find((c: { id: string }) => c.id === category.id)).toMatchObject({ active: false, defaultGroupId: group.id });

    await http().delete(`/api/groups/${group.id}/members/${networkAgent.id}`).set('Cookie', admin).expect(204);
    const { body: groups } = await http().get('/api/groups').set('Cookie', admin).expect(200);
    expect(groups.find((g: { id: string }) => g.id === group.id)).toMatchObject({ manager: { id: networkAgent.id }, members: [] });
  });
});
