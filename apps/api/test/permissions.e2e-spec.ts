import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin } from './helpers.js';

type Who = 'anonymous' | 'requester' | 'approver' | 'agent' | 'manager' | 'admin';
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
const SIGNED_IN: Who[] = ['requester', 'approver', 'agent', 'manager', 'admin'];
const STAFF: Who[] = ['agent', 'manager', 'admin'];
const ADMIN: Who[] = ['admin'];

/**
 * Who may call each endpoint. Guards run before validation, so a write the role may make
 * is sent an invalid body and answers 400 (or 404 for an id that doesn't exist): nothing
 * is changed, yet the guard's decision is visible. A refused call answers 403, and an
 * anonymous one 401.
 */
const x = randomUUID();
const MATRIX: { method: Method; path: string; body?: object; allowed: Who[]; ok: number }[] = [
  { method: 'get', path: '/api/me', allowed: SIGNED_IN, ok: 200 },
  { method: 'get', path: '/api/users', allowed: STAFF, ok: 200 },
  { method: 'post', path: '/api/users', body: {}, allowed: ADMIN, ok: 400 },
  { method: 'patch', path: `/api/users/${x}`, body: { name: '' }, allowed: ADMIN, ok: 400 },
  { method: 'post', path: '/api/users/import', body: {}, allowed: ADMIN, ok: 400 },
  { method: 'post', path: '/api/me/password', body: {}, allowed: SIGNED_IN, ok: 400 },
  { method: 'get', path: '/api/groups', allowed: STAFF, ok: 200 },
  { method: 'post', path: '/api/groups', body: {}, allowed: ADMIN, ok: 400 },
  { method: 'patch', path: `/api/groups/${x}`, body: { name: '' }, allowed: ADMIN, ok: 400 },
  { method: 'put', path: `/api/groups/${x}/members/${x}`, allowed: ADMIN, ok: 400 },
  { method: 'delete', path: `/api/groups/${x}/members/${x}`, allowed: ADMIN, ok: 400 },
  { method: 'get', path: '/api/categories', allowed: SIGNED_IN, ok: 200 },
  { method: 'post', path: '/api/categories', body: {}, allowed: ADMIN, ok: 400 },
  { method: 'patch', path: `/api/categories/${x}`, body: { name: '' }, allowed: ADMIN, ok: 400 },
  { method: 'get', path: '/api/catalog-items', allowed: SIGNED_IN, ok: 200 },
  { method: 'post', path: '/api/catalog-items', body: {}, allowed: ADMIN, ok: 400 },
  { method: 'patch', path: `/api/catalog-items/${x}`, body: { name: '' }, allowed: ADMIN, ok: 400 },
  { method: 'get', path: '/api/kb/articles', allowed: SIGNED_IN, ok: 200 },
  { method: 'post', path: '/api/kb/articles', body: {}, allowed: STAFF, ok: 400 },
  { method: 'patch', path: '/api/kb/articles/no-such-article', body: { title: '' }, allowed: STAFF, ok: 400 },
  { method: 'get', path: '/api/reports/summary', allowed: STAFF, ok: 200 },
  { method: 'get', path: '/api/approvals', allowed: SIGNED_IN, ok: 200 },
  { method: 'get', path: '/api/tickets', allowed: SIGNED_IN, ok: 200 },
  { method: 'post', path: '/api/tickets', body: {}, allowed: SIGNED_IN, ok: 400 },
];
const ALL = 'new,pending_approval,assigned,in_progress,on_hold,resolved,closed,rejected';
const EVERYONE: Who[] = ['anonymous', ...SIGNED_IN];

describe('Permissions by role (e2e)', () => {
  let app: INestApplication<App>;
  const cookies = {} as Record<Who, string | null>;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    const admin = await signInAdmin(app);
    cookies.anonymous = null;
    cookies.admin = admin;
    for (const role of ['requester', 'approver', 'agent', 'manager'] as const) cookies[role] = (await createUser(app, admin, [role])).cookie;
  });

  afterAll(() => app?.close());

  const call = (who: Who, method: Method, path: string, body?: object) => {
    const req = http()[method](path);
    if (cookies[who]) req.set('Cookie', cookies[who]!);
    return body ? req.send(body) : req;
  };

  it.each(MATRIX.map((row) => [`${row.method.toUpperCase()} ${row.path.replace(x, ':id').replace(x, ':id')}`, row] as const))(
    '%s',
    async (_name, row) => {
      const got: Record<string, number> = {};
      const want: Record<string, number> = {};
      for (const who of EVERYONE) {
        got[who] = (await call(who, row.method, row.path, row.body)).status;
        want[who] = row.allowed.includes(who) ? row.ok : who === 'anonymous' ? 401 : 403;
      }
      expect(got).toEqual(want);
    },
  );
});

describe('Who sees which ticket (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
  });

  afterAll(() => app?.close());

  it("keeps a requester out of someone else's ticket, whatever they ask for", async () => {
    const [alice, bob] = await Promise.all([createUser(app, admin), createUser(app, admin)]);
    const { body: ticket } = await http()
      .post('/api/tickets')
      .set('Cookie', alice.cookie)
      .send({ type: 'incident', title: 'Laptop will not start' })
      .expect(201);

    await http().get(`/api/tickets/${ticket.number}`).set('Cookie', bob.cookie).expect(404);
    await http().get(`/api/tickets/${ticket.number}/activity`).set('Cookie', bob.cookie).expect(404);
    await http().get(`/api/tickets/${ticket.number}/comments`).set('Cookie', bob.cookie).expect(404);
    await http().post(`/api/tickets/${ticket.number}/comments`).set('Cookie', bob.cookie).send({ body: 'Me too' }).expect(404);
    // Filtering by another requester only ever narrows what Bob may already see.
    const { body: list } = await http().get('/api/tickets').query({ requester: alice.id, status: ALL }).set('Cookie', bob.cookie).expect(200);
    expect(list.items).toEqual([]);
    const { body: search } = await http().get('/api/tickets').query({ q: ticket.number }).set('Cookie', bob.cookie).expect(200);
    expect(search.total).toBe(0);
  });

  const hardware = async (cookie: string) =>
    ((await http().get('/api/categories').set('Cookie', cookie).expect(200)).body as { id: string; name: string }[]).find((c) => c.name === 'Hardware')!.id;

  it('lets a requester follow their own ticket, but not edit it or move it along', async () => {
    const alice = await createUser(app, admin);
    const { body: ticket } = await http()
      .post('/api/tickets')
      .set('Cookie', alice.cookie)
      .send({ type: 'incident', title: 'Keyboard missing keys', categoryId: await hardware(alice.cookie) })
      .expect(201);
    expect(ticket.status).toBe('assigned');
    await http().get(`/api/tickets/${ticket.number}`).set('Cookie', alice.cookie).expect(200);
    await http().patch(`/api/tickets/${ticket.number}`).set('Cookie', alice.cookie).send({ priority: 'P1' }).expect(403);
    await http().post(`/api/tickets/${ticket.number}/transitions`).set('Cookie', alice.cookie).send({ to: 'in_progress' }).expect(403);
  });

  it('shows an approver only the requests in their own chain', async () => {
    const [approver, requester] = await Promise.all([createUser(app, admin, ['approver']), createUser(app, admin)]);
    const { body: items } = await http().get('/api/catalog-items').set('Cookie', requester.cookie).expect(200);
    const laptop = items.find((i: { name: string }) => i.name === 'New laptop');
    const { body: request_ } = await http()
      .post('/api/tickets')
      .set('Cookie', requester.cookie)
      .send({ type: 'request', catalogItemId: laptop.id, formData: { reason: 'New joiner', model: 'Standard' } });
    // Whatever the item's form asks, this approver is in no chain, so sees nothing either way.
    if (request_.number) {
      await http().get(`/api/tickets/${request_.number}`).set('Cookie', approver.cookie).expect(404);
      await http().get(`/api/tickets/${request_.number}/approvals`).set('Cookie', approver.cookie).expect(404);
    }
    const { body: waiting } = await http().get('/api/approvals').set('Cookie', approver.cookie).expect(200);
    expect(waiting).toEqual([]);
    const { body: list } = await http().get('/api/tickets').query({ status: ALL }).set('Cookie', approver.cookie).expect(200);
    expect(list.total).toBe(0);
  });
});
