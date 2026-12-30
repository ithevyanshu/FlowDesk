import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, joinGroup, signInAdmin, type TestUser } from './helpers.js';

interface Rule {
  id: string;
  table: string;
  operation: string;
  field: string | null;
  roles: string[];
  condition: string;
  locked: boolean;
}

describe('Access control rules (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  const http = () => request(app.getHttpServer());
  const rules = async () => (await http().get('/api/acl-rules').set('Cookie', admin).expect(200)).body.rules as Rule[];
  const find = async (match: Partial<Rule>) =>
    (await rules()).find((r) => Object.entries(match).every(([k, v]) => JSON.stringify(r[k as keyof Rule]) === JSON.stringify(v)))!;
  const change = (id: string, body: object) => http().patch(`/api/acl-rules/${id}`).set('Cookie', admin).send(body);
  const add = (body: object) => http().post('/api/acl-rules').set('Cookie', admin).send({ description: 'test', ...body }).expect(201);

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    requester = await createUser(app, admin, ['requester']);
    agent = await createUser(app, admin, ['agent']);
  });

  // Rules are shared by every test file: put the shipped defaults back.
  afterAll(async () => {
    await http().post('/api/acl-rules/reset').set('Cookie', admin).expect(200);
    await app?.close();
  });

  it('tells each person what they can do, and lets only admins see or change the rules', async () => {
    const me = await http().get('/api/me').set('Cookie', requester.cookie).expect(200);
    expect(me.body.access.incidents).toEqual({ read: true, create: true, write: true });
    expect(me.body.access.users).toEqual({ read: false, create: false, write: false });
    expect(me.body.access.slas.read).toBe(false);
    await http().get('/api/acl-rules').set('Cookie', agent.cookie).expect(403);
    await http().post('/api/acl-rules').set('Cookie', agent.cookie).send({}).expect(403);
  });

  it('closes and opens a table for a role, operation by operation', async () => {
    const read = await find({ table: 'users', operation: 'read', roles: ['agent', 'manager'] });
    await change(read.id, { active: false }).expect(200);
    await http().get('/api/users').set('Cookie', agent.cookie).expect(403);
    await change(read.id, { active: true }).expect(200);
    await http().get('/api/users').set('Cookie', agent.cookie).expect(200);

    // Create without write: an agent may add groups but not change them.
    const rule = await add({ table: 'groups', operation: 'create', roles: ['agent'] });
    await http().post('/api/groups').set('Cookie', agent.cookie).send({}).expect(400); // let through; the body is invalid
    const { body: groups } = await http().get('/api/groups').set('Cookie', agent.cookie).expect(200);
    await http().patch(`/api/groups/${groups[0].id}`).set('Cookie', agent.cookie).send({ name: 'Renamed' }).expect(403);
    await http().delete(`/api/acl-rules/${rule.body.id}`).set('Cookie', admin).expect(204);
    await http().post('/api/groups').set('Cookie', agent.cookie).send({}).expect(403);
  });

  it('treats incidents and requests as separate tables', async () => {
    const raise = (type: string) => http().post('/api/tickets').set('Cookie', requester.cookie).send({ type, title: `Access check ${type}` });
    const incident = await raise('incident').expect(201);
    const create = await find({ table: 'incidents', operation: 'create', field: null });
    await change(create.id, { roles: ['agent', 'manager', 'admin'] }).expect(200);
    await raise('incident').expect(403);
    await raise('service_request').expect(201);

    const write = await find({ table: 'incidents', operation: 'write', field: null, roles: ['requester'] });
    await change(write.id, { active: false }).expect(200);
    // They still see their incident, but can no longer reply on it.
    await http().get(`/api/tickets/${incident.body.number}`).set('Cookie', requester.cookie).expect(200);
    await http().post(`/api/tickets/${incident.body.number}/comments`).set('Cookie', requester.cookie).field('body', 'Any news?').expect(403);

    const read = await find({ table: 'incidents', operation: 'read', field: null, roles: ['requester'] });
    await change(read.id, { active: false }).expect(200);
    await http().get(`/api/tickets/${incident.body.number}`).set('Cookie', requester.cookie).expect(404);
    await http().get('/api/tickets?type=incident').set('Cookie', requester.cookie).expect(403);
    const list = await http().get('/api/tickets?status=new,assigned').set('Cookie', requester.cookie).expect(200);
    expect((list.body.items as { type: string }[]).every((t) => t.type === 'service_request')).toBe(true);
    await http().post('/api/acl-rules/reset').set('Cookie', admin).expect(200);
  });

  it('applies conditions: an agent limited to their groups’ incidents sees only those', async () => {
    const mine = await createUser(app, admin, ['agent']);
    await joinGroup(app, admin, 'Network Team', mine.id);
    const { body: categories } = await http().get('/api/categories').set('Cookie', requester.cookie).expect(200);
    const network = categories.find((c: { name: string }) => c.name === 'Network').id;
    const hardware = categories.find((c: { name: string }) => c.name === 'Hardware').id;
    const ours = await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'Ours', categoryId: network }).expect(201);
    const theirs = await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'Theirs', categoryId: hardware }).expect(201);

    const staffRead = await find({ table: 'incidents', operation: 'read', field: null, roles: ['agent', 'manager', 'admin'] });
    await change(staffRead.id, { roles: ['manager', 'admin'] }).expect(200);
    await add({ table: 'incidents', operation: 'read', roles: ['agent'], condition: 'my_groups' });

    await http().get(`/api/tickets/${ours.body.number}`).set('Cookie', mine.cookie).expect(200);
    await http().get(`/api/tickets/${theirs.body.number}`).set('Cookie', mine.cookie).expect(404);
    const list = await http().get('/api/tickets?type=incident').set('Cookie', mine.cookie).expect(200);
    const numbers = (list.body.items as { number: string }[]).map((t) => t.number);
    expect(numbers).toContain(ours.body.number);
    expect(numbers).not.toContain(theirs.body.number);

    // Conditions are for tickets, and not for creating them.
    await http().post('/api/acl-rules').set('Cookie', admin).send({ table: 'users', operation: 'read', roles: [], condition: 'my_groups', description: '' }).expect(400);
    await http().post('/api/acl-rules').set('Cookie', admin).send({ table: 'incidents', operation: 'create', roles: [], condition: 'my_groups', description: '' }).expect(400);
    await http().post('/api/acl-rules/reset').set('Cookie', admin).expect(200);
  });

  it('narrows fields: who may change priority, and who reads work notes', async () => {
    const ticket = await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'Field rules' }).expect(201);
    const ref = ticket.body.number;
    await http().patch(`/api/tickets/${ref}`).set('Cookie', agent.cookie).send({ priority: 'P2' }).expect(200);

    const priority = await find({ table: 'incidents', operation: 'write', field: 'priority' });
    await change(priority.id, { roles: ['manager', 'admin'] }).expect(200);
    await http().patch(`/api/tickets/${ref}`).set('Cookie', agent.cookie).send({ priority: 'P1' }).expect(403);
    const detail = await http().get(`/api/tickets/${ref}`).set('Cookie', agent.cookie).expect(200);
    expect(detail.body.editable).toMatchObject({ priority: false, category: true, assignee: true });

    await http().post(`/api/tickets/${ref}/comments`).set('Cookie', agent.cookie).field('body', 'Checked the switch').field('internal', 'true').expect(201);
    const notes = await find({ table: 'incidents', operation: 'read', field: 'work_notes' });
    await change(notes.id, { roles: ['requester', 'agent', 'manager', 'admin'] }).expect(200);
    const { body: thread } = await http().get(`/api/tickets/${ref}/comments`).set('Cookie', requester.cookie).expect(200);
    expect((thread as { internal: boolean }[]).some((c) => c.internal)).toBe(true);
    await http().post('/api/acl-rules/reset').set('Cookie', admin).expect(200);
    const { body: after } = await http().get(`/api/tickets/${ref}/comments`).set('Cookie', requester.cookie).expect(200);
    expect((after as { internal: boolean }[]).some((c) => c.internal)).toBe(false);
  });

  it('leaves work notes to admins, not everyone, when their rules are switched off', async () => {
    const { body: ticket } = await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'Closed field' }).expect(201);
    const notes = async (cookie: string) => ((await http().get(`/api/tickets/${ticket.number}/comments`).set('Cookie', cookie).expect(200)).body as { internal: boolean }[]).filter((c) => c.internal).length;
    await http().post(`/api/tickets/${ticket.number}/comments`).set('Cookie', agent.cookie).field('body', 'Between us').field('internal', 'true').expect(201);
    expect(await notes(agent.cookie)).toBe(1);
    for (const rule of (await rules()).filter((r) => r.table === 'incidents' && r.field === 'work_notes')) await change(rule.id, { active: false }).expect(200);
    expect(await notes(requester.cookie)).toBe(0);
    expect(await notes(agent.cookie)).toBe(0);
    expect(await notes(admin)).toBe(1);
    await http().post('/api/acl-rules/reset').set('Cookie', admin).expect(200);
    expect(await notes(agent.cookie)).toBe(1);
  });

  it('keeps built-in rules: admins always manage users, and everyone reads categories', async () => {
    const locked = (await rules()).filter((r) => r.locked);
    expect(locked.map((r) => `${r.table}.${r.operation}${r.field ? `.${r.field}` : ''}`).sort()).toEqual(
      ['catalog.read', 'categories.read', 'users.create', 'users.read', 'users.write', 'users.write.roles'].sort(),
    );
    await change(locked[0].id, { active: false }).expect(409);
    await http().delete(`/api/acl-rules/${locked[0].id}`).set('Cookie', admin).expect(409);
    await http().get('/api/categories').set('Cookie', requester.cookie).expect(200);
  });

  it('lets each person set their own availability', async () => {
    const { body } = await http().patch('/api/me').set('Cookie', agent.cookie).send({ availability: 'busy' }).expect(200);
    expect(body.availability).toBe('busy');
    await http().patch('/api/me').set('Cookie', agent.cookie).send({ availability: 'asleep' }).expect(400);
    const users = await http().get('/api/users').set('Cookie', admin).expect(200);
    expect((users.body as { id: string; availability: string }[]).find((u) => u.id === body.id)?.availability).toBe('busy');
  });
});

describe('SLA definitions and ticket SLAs (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let agent: TestUser;
  let requester: TestUser;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    agent = await createUser(app, admin, ['agent']);
    requester = await createUser(app, admin, ['requester']);
  });
  afterAll(() => app?.close());

  it('lists definitions for the desk, and lets admins add one for a single ticket type', async () => {
    const { body: list } = await http().get('/api/sla-definitions').set('Cookie', agent.cookie).expect(200);
    expect(list.map((d: { name: string }) => d.name)).toEqual(expect.arrayContaining(['P1 tickets', 'P4 tickets']));
    await http().get('/api/sla-definitions').set('Cookie', requester.cookie).expect(403);
    await http().post('/api/sla-definitions').set('Cookie', agent.cookie).send({}).expect(403);

    const definition = {
      name: 'P2 service requests',
      ticketType: 'service_request',
      priority: 'P2',
      responseMinutes: 60,
      resolutionMinutes: 600,
      calendarId: null,
      warnAtPercent: 75,
    };
    await http().post('/api/sla-definitions').set('Cookie', admin).send({ ...definition, resolutionMinutes: 30 }).expect(400);
    const { body: created } = await http().post('/api/sla-definitions').set('Cookie', admin).send(definition).expect(201);
    // Only one active definition per priority and type.
    await http().post('/api/sla-definitions').set('Cookie', admin).send({ ...definition, name: 'Duplicate' }).expect(409);

    // A P2 request now starts on it; a P2 incident still on the definition for every ticket.
    const request_ = await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'service_request', title: 'Need a monitor', priority: 'P2' }).expect(201);
    const incident = await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'Screen flickers', priority: 'P2' }).expect(201);
    const { body: req } = await http().get(`/api/tickets/${request_.body.number}`).set('Cookie', agent.cookie).expect(200);
    expect(req.slas.map((s: { definition: { name: string }; targetMinutes: number }) => [s.definition.name, s.targetMinutes])).toEqual([
      ['P2 service requests', 60],
      ['P2 service requests', 600],
    ]);
    const { body: inc } = await http().get(`/api/tickets/${incident.body.number}`).set('Cookie', agent.cookie).expect(200);
    expect(inc.slas[0].definition.name).toBe('P2 tickets');

    // The list of every ticket's clocks, filtered by definition and state.
    const { body: clocks } = await http().get(`/api/ticket-slas?definition=${created.id}&state=on_track,at_risk`).set('Cookie', agent.cookie).expect(200);
    expect(clocks.items.every((c: { ticket: { number: string } }) => c.ticket.number === request_.body.number)).toBe(true);
    expect(clocks.total).toBe(2);
    await http().get('/api/ticket-slas').set('Cookie', requester.cookie).expect(403);

    await http().patch(`/api/sla-definitions/${created.id}`).set('Cookie', admin).send({ active: false }).expect(200);
  });
});

describe('List layouts (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
  });
  afterAll(() => app?.close());

  it('lets only list editors choose the columns everyone sees', async () => {
    const editor = await createUser(app, admin, ['agent', 'list_editor']);
    const agent = await createUser(app, admin, ['agent']);
    await http().put('/api/list-layouts/incidents').set('Cookie', agent.cookie).send({ columns: ['number'] }).expect(403);
    await http().put('/api/list-layouts/incidents').set('Cookie', admin).send({ columns: ['number'] }).expect(403); // admin alone isn't enough
    await http().put('/api/list-layouts/incidents').set('Cookie', editor.cookie).send({ columns: ['number', 'title', 'sla'] }).expect(200);
    const { body } = await http().get('/api/list-layouts').set('Cookie', agent.cookie).expect(200);
    expect(body.incidents).toEqual(['number', 'title', 'sla']);
    await http().delete('/api/list-layouts/incidents').set('Cookie', editor.cookie).expect(204);
    expect((await http().get('/api/list-layouts').set('Cookie', agent.cookie).expect(200)).body.incidents).toBeUndefined();
  });
});
