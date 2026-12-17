import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin } from './helpers.js';

describe('Per-table access by role (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: string;
  let agent: string;
  const http = () => request(app.getHttpServer());
  const setRules = (rules: { table: string; role: string; level: string }[]) =>
    http().put('/api/access').set('Cookie', admin).send({ rules }).expect(200);

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    requester = (await createUser(app, admin, ['requester'])).cookie;
    agent = (await createUser(app, admin, ['agent'])).cookie;
  });

  // Rules are shared by every test file: put the shipped defaults back.
  afterAll(async () => {
    const { body } = await http().get('/api/access').set('Cookie', admin);
    const rules = Object.entries(body.defaults as Record<string, Record<string, string>>).flatMap(([table, roles]) =>
      Object.entries(roles).map(([role, level]) => ({ table, role, level })),
    );
    await setRules(rules);
    await app?.close();
  });

  it('tells each person how far they reach, and lets only admins see or change the rules', async () => {
    const me = await http().get('/api/me').set('Cookie', requester).expect(200);
    expect(me.body.access).toMatchObject({ incidents: 'write', users: 'none', knowledge: 'read', reports: 'none' });
    await http().get('/api/access').set('Cookie', agent).expect(403);
    await http().put('/api/access').set('Cookie', agent).send({ rules: [] }).expect(403);
  });

  it('closes and opens a table for a role', async () => {
    await http().get('/api/users').set('Cookie', agent).expect(200);
    await setRules([{ table: 'users', role: 'agent', level: 'none' }]);
    await http().get('/api/users').set('Cookie', agent).expect(403);
    await setRules([{ table: 'groups', role: 'agent', level: 'write' }]);
    await http().post('/api/groups').set('Cookie', agent).send({}).expect(400); // allowed through; the body is invalid
    await setRules([
      { table: 'users', role: 'agent', level: 'read' },
      { table: 'groups', role: 'agent', level: 'read' },
    ]);
    await http().get('/api/users').set('Cookie', agent).expect(200);
    await http().post('/api/groups').set('Cookie', agent).send({}).expect(403);
  });

  it('treats incidents and requests as separate tables', async () => {
    const raise = (type: string) => http().post('/api/tickets').set('Cookie', requester).send({ type, title: `Access check ${type}` });
    const incident = await raise('incident').expect(201);
    await setRules([{ table: 'incidents', role: 'requester', level: 'read' }]);
    await raise('incident').expect(403);
    await raise('service_request').expect(201);
    // Read still shows their own incident, but they can no longer reply on it.
    await http().get(`/api/tickets/${incident.body.number}`).set('Cookie', requester).expect(200);
    await http().post(`/api/tickets/${incident.body.number}/comments`).set('Cookie', requester).field('body', 'Any news?').expect(403);

    await setRules([{ table: 'incidents', role: 'requester', level: 'none' }]);
    await http().get(`/api/tickets/${incident.body.number}`).set('Cookie', requester).expect(404);
    await http().get('/api/tickets?type=incident').set('Cookie', requester).expect(403);
    const list = await http().get('/api/tickets?status=new,assigned').set('Cookie', requester).expect(200);
    expect((list.body.items as { type: string }[]).every((t) => t.type === 'service_request')).toBe(true);
    await setRules([{ table: 'incidents', role: 'requester', level: 'write' }]);
  });

  it('keeps the floors: admins always manage users, and everyone reads categories', async () => {
    const { body } = await setRules([
      { table: 'users', role: 'admin', level: 'none' },
      { table: 'categories', role: 'requester', level: 'none' },
    ]);
    expect(body.matrix.users.admin).toBe('write');
    expect(body.matrix.categories.requester).toBe('read');
    await http().get('/api/categories').set('Cookie', requester).expect(200);
  });

  it('lets each person set their own availability', async () => {
    const { body } = await http().patch('/api/me').set('Cookie', agent).send({ availability: 'busy' }).expect(200);
    expect(body.availability).toBe('busy');
    await http().patch('/api/me').set('Cookie', agent).send({ availability: 'asleep' }).expect(400);
    const users = await http().get('/api/users').set('Cookie', admin).expect(200);
    expect((users.body as { id: string; availability: string }[]).find((u) => u.id === body.id)?.availability).toBe('busy');
  });
});
