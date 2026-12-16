import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;

describe('Tickets: create, list, view (e2e)', () => {
  let app: INestApplication<App>;
  let alice: TestUser; // requester
  let bob: TestUser; // another requester
  let agent: TestUser;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    const admin = await signInAdmin(app);
    [alice, bob, agent] = await Promise.all([
      createUser(app, admin),
      createUser(app, admin),
      createUser(app, admin, ['agent']),
    ]);
  });

  afterAll(() => app?.close());

  const raise = (user: TestUser, body: Record<string, unknown>) =>
    http().post('/api/tickets').set('Cookie', user.cookie).send(body);

  it('creates an incident with a number and default priority, routed by category', async () => {
    const { body: categories } = await http().get('/api/categories').set('Cookie', alice.cookie).expect(200);
    const hardware = categories.find((c: { name: string }) => c.name === 'Hardware');

    const { body } = await raise(alice, { type: 'incident', title: 'Laptop will not boot', categoryId: hardware.id }).expect(201);
    expect(body).toMatchObject({
      type: 'incident',
      status: 'assigned',
      group: { name: 'Desktop Support' },
      priority: 'P3',
      title: 'Laptop will not boot',
      requester: { id: alice.id },
      createdBy: { id: alice.id },
      category: { name: 'Hardware' },
      assignee: null,
    });
    expect(body.number).toMatch(/^INC\d{7}$/);
  });

  it('creates a service request from a catalog item, taking its category and priority', async () => {
    const { body: items } = await http().get('/api/catalog-items').set('Cookie', alice.cookie).expect(200);
    const laptop = items.find((i: { name: string }) => i.name === 'New laptop');

    const { body } = await raise(alice, {
      type: 'service_request',
      title: 'Laptop for new joiner',
      catalogItemId: laptop.id,
      formData: { model: 'Standard', justification: 'Starts Monday' },
    }).expect(201);
    expect(body.number).toMatch(/^REQ\d{7}$/);
    expect(body).toMatchObject({ priority: 'P3', category: { name: 'Hardware' }, catalogItem: { name: 'New laptop' } });
  });

  it('rejects invalid tickets', async () => {
    await raise(alice, { type: 'incident', title: 'x' }).expect(400);
    await raise(alice, { type: 'problem', title: 'Valid title' }).expect(400);
    await raise(alice, { type: 'incident', title: 'Valid title', categoryId: crypto.randomUUID() }).expect(400);
    const { body: items } = await http().get('/api/catalog-items').set('Cookie', alice.cookie).expect(200);
    const laptop = items.find((i: { name: string }) => i.name === 'New laptop');
    const res = await raise(alice, { type: 'service_request', title: 'Laptop', catalogItemId: laptop.id, formData: { model: ' ' } }).expect(400);
    expect(res.body.message).toBe('Required: Model, Business justification');
  });

  it('only staff raise tickets for someone else', async () => {
    await raise(alice, { type: 'incident', title: 'For Bob', requesterId: bob.id }).expect(403);
    const { body } = await raise(agent, { type: 'incident', title: 'Phoned in by Bob', requesterId: bob.id, priority: 'P2' }).expect(201);
    expect(body).toMatchObject({ requester: { id: bob.id }, createdBy: { id: agent.id }, priority: 'P2' });

    // Bob sees the ticket raised for him.
    await http().get(`/api/tickets/${body.number}`).set('Cookie', bob.cookie).expect(200);
  });

  it('shows requesters only their own tickets, and staff all of them', async () => {
    const { body: mine } = await raise(bob, { type: 'incident', title: 'Bob private issue' }).expect(201);

    const aliceList = await http().get('/api/tickets').set('Cookie', alice.cookie).expect(200);
    expect(aliceList.body.items.every((t: { requesterName: string }) => t.requesterName === alice.name)).toBe(true);
    expect(aliceList.body.total).toBe(2);

    // Not visible: 404, by id and by number, so ticket numbers can't be probed.
    await http().get(`/api/tickets/${mine.id}`).set('Cookie', alice.cookie).expect(404);
    await http().get(`/api/tickets/${mine.number}`).set('Cookie', alice.cookie).expect(404);

    const agentView = await http().get(`/api/tickets/${mine.number.toLowerCase()}`).set('Cookie', agent.cookie).expect(200);
    expect(agentView.body.id).toBe(mine.id);
    const agentList = await http().get('/api/tickets').query({ requester: bob.id }).set('Cookie', agent.cookie).expect(200);
    expect(agentList.body.total).toBe(2);
  });

  it('filters, searches and paginates', async () => {
    const byType = await http().get('/api/tickets').query({ type: 'service_request' }).set('Cookie', alice.cookie).expect(200);
    expect(byType.body.items.map((t: { type: string }) => t.type)).toEqual(['service_request']);

    const search = await http().get('/api/tickets').query({ q: 'BOOT' }).set('Cookie', alice.cookie).expect(200);
    expect(search.body.items.map((t: { title: string }) => t.title)).toEqual(['Laptop will not boot']);

    const status = await http().get('/api/tickets?status=new,assigned').set('Cookie', alice.cookie).expect(200);
    expect(status.body.total).toBe(2);

    const page = await http().get('/api/tickets').query({ pageSize: 1, page: 2 }).set('Cookie', alice.cookie).expect(200);
    expect(page.body).toMatchObject({ total: 2, page: 2, pageSize: 1 });
    expect(page.body.items).toHaveLength(1);
    // Newest first.
    expect(page.body.items[0].title).toBe('Laptop will not boot');

    await http().get('/api/tickets').query({ pageSize: 1000 }).set('Cookie', alice.cookie).expect(400);
    await http().get('/api/tickets/not-a-ticket').set('Cookie', alice.cookie).expect(400);
  });

  it('filters by created date', async () => {
    const { body: created } = await raise(alice, { type: 'incident', title: 'Date filter check' }).expect(201);
    const list = (q: string) => http().get(`/api/tickets?requester=me&${q}`).set('Cookie', alice.cookie).expect(200);

    const before = new Date(new Date(created.createdAt).getTime() - 60_000).toISOString();
    const after = new Date(new Date(created.createdAt).getTime() + 60_000).toISOString();
    const numbers = (body: { items: { number: string }[] }) => body.items.map((t) => t.number);

    expect(numbers((await list(`from=${before}`)).body)).toContain(created.number);
    expect(numbers((await list(`from=${after}`)).body)).not.toContain(created.number);
    expect(numbers((await list(`to=${before}`)).body)).not.toContain(created.number);
    await http().get('/api/tickets?from=not-a-date').set('Cookie', alice.cookie).expect(400);
  });
});
