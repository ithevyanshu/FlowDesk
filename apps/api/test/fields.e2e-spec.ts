import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { randomUUID } from 'node:crypto';
import { createApp, createUser, signInAdmin, type TestUser } from './helpers.js';

const cookieOf = (res: request.Response) =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-sid='))!
    .split(';')[0];

describe('Table fields (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let agent: TestUser;
  let requester: TestUser;
  const http = () => request(app.getHttpServer());
  const change = (table: string, key: string, body: object) => http().patch(`/api/tables/${table}/fields/${key}`).set('Cookie', admin).send(body);
  const added: [string, string][] = [];

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [agent, requester] = await Promise.all([createUser(app, admin, ['agent']), createUser(app, admin)]);
  });

  // Field rules are shared by every test file: switch off what this file added and changed.
  afterAll(async () => {
    for (const [table, key] of added) await change(table, key, { active: false, mandatory: false, states: {} });
    await change('incidents', 'category', { mandatory: false, states: {} });
    await app?.close();
  });

  const addField = async (table: string, body: object) => {
    const { body: field } = await http().post(`/api/tables/${table}/fields`).set('Cookie', admin).send(body).expect(201);
    added.push([table, field.key]);
    return field as { key: string };
  };

  it('lists every table’s fields to everyone, and lets only admins change them', async () => {
    const { body } = await http().get('/api/tables').set('Cookie', requester.cookie).expect(200);
    expect(Object.keys(body)).toEqual(expect.arrayContaining(['incidents', 'requests', 'subtasks', 'users', 'groups', 'categories', 'catalog', 'knowledge', 'slas']));
    expect(body.incidents.fields.find((f: { key: string }) => f.key === 'title')).toMatchObject({ core: true, mandatory: true });
    await http().post('/api/tables/incidents/fields').set('Cookie', agent.cookie).send({ label: 'Site', type: 'text' }).expect(403);
    await change('incidents', 'title', { hidden: true }).expect(409);
  });

  it('lists the fields FlowDesk keeps, with nothing to set', async () => {
    const { body } = await http().get('/api/tables').set('Cookie', admin).expect(200);
    const incident = (key: string) => body.incidents.fields.find((f: { key: string }) => f.key === key);
    expect(incident('number')).toMatchObject({ label: 'Number', builtIn: true, fixed: true });
    expect(incident('sys_id')).toMatchObject({ label: 'Sys ID', prop: 'id', fixed: true });
    for (const table of Object.values<{ fields: { key: string }[] }>(body)) expect(table.fields.map((f) => f.key)).toContain('sys_id');
    await change('incidents', 'number', { hidden: true }).expect(409);
  });

  it('gives lists every field they offer, to show, sort and filter by', async () => {
    // A workspace of its own, with the CRM on.
    const run = randomUUID().slice(0, 8);
    const own = cookieOf(
      await http()
        .post('/api/signup')
        .send({ organisation: { name: `Lists ${run}`, kind: 'company' }, admin: { name: 'Lists Admin', email: `lists-${run}@example.com`, password: 'lists-password-123' }, timeZone: 'Asia/Kolkata' })
        .expect(201),
    );
    await http().patch('/api/organisation').set('Cookie', own).send({ crmEnabled: true }).expect(200);
    const make = (path: string, body: object) => http().post(`/api${path}`).set('Cookie', own).send(body).expect(201);
    await make('/tickets', { type: 'incident', title: 'Listed', description: 'A field on the list' });
    const { body: company } = await make('/companies', { name: 'Listed' });
    await make('/contacts', { name: 'Listed', company: company.number });
    await make('/deals', { title: 'Listed', company: company.number });
    await make('/problems', { title: 'Listed', priority: 'P3' });
    const { body: tables } = await http().get('/api/tables').set('Cookie', own).expect(200);
    const lists: Record<string, string> = {
      incidents: '/api/tickets?type=incident',
      requests: '/api/tickets?type=service_request',
      subtasks: '/api/subtasks?',
      problems: '/api/problems?',
      changes: '/api/changes?',
      assets: '/api/assets?',
      companies: '/api/companies?',
      contacts: '/api/contacts?',
      deals: '/api/deals?',
    };
    const kinds: Record<string, string> = { datetime: 'LASTDAYS5', checkbox: '=true' };
    for (const table of ['incidents', 'companies', 'contacts', 'deals', 'problems']) {
      const { body } = await http().get(lists[table]).set('Cookie', own).expect(200);
      expect(body.items[0].more).toHaveProperty('created_by', 'Lists Admin');
    }
    for (const [table, path] of Object.entries(lists)) {
      const listed = tables[table].fields.filter((f: { listed: boolean }) => f.listed) as { key: string; kind: string; choices?: string[] }[];
      expect(listed.length).toBeGreaterThan(2);
      const check = async ({ key, kind, choices }: (typeof listed)[number]) => {
        const op = choices ? `=${choices[0]}` : (kinds[kind] ?? 'LIKEa');
        const { body, status } = await http().get(`${path}&sort=${key}&dir=desc&filter=${encodeURIComponent(key + op)}`).set('Cookie', own);
        expect([table, key, status]).toEqual([table, key, 200]);
        for (const row of body.items) if (key !== 'sys_id') expect(row.more).toHaveProperty(key);
      };
      for (let i = 0; i < listed.length; i += 5) await Promise.all(listed.slice(i, i + 5).map(check));
    }
  });

  it('keeps the desk’s fields off a requester’s own list', async () => {
    const { body: tables } = await http().get('/api/tables').set('Cookie', requester.cookie).expect(200);
    expect(tables.incidents.fields.some((f: { listed: boolean }) => f.listed)).toBe(false);
    const { body: made } = await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'Mine' }).expect(201);
    const { body } = await http().get('/api/tickets?type=incident').set('Cookie', requester.cookie).expect(200);
    const row = body.items.find((t: { number: string }) => t.number === made.number);
    expect(row).toBeDefined();
    expect(row.more ?? {}).toEqual({});
    await http().get(`/api/tickets?type=incident&filter=${encodeURIComponent('hold_reasonLIKEa')}`).set('Cookie', requester.cookie).expect(400);
  });

  it('adds a column that records hold, checked by type', async () => {
    const site = await addField('groups', { label: 'Cost centre', type: 'choice', options: ['IT-100', 'IT-200'] });
    expect(site.key).toMatch(/^u_cost_centre/);
    const name = `Group ${Date.now()}`;
    await http().post('/api/groups').set('Cookie', admin).send({ name, custom: { [site.key]: 'IT-300' } }).expect(400);
    const { body: group } = await http().post('/api/groups').set('Cookie', admin).send({ name, custom: { [site.key]: 'IT-100' } }).expect(201);
    expect(group.custom).toEqual({ [site.key]: 'IT-100' });
    await http().post('/api/groups').set('Cookie', admin).send({ name: `${name} 2`, custom: { u_nothing_here: 1 } }).expect(400);
  });

  it('makes a built-in field mandatory, and a column mandatory in one state', async () => {
    await change('incidents', 'category', { mandatory: true }).expect(200);
    const missing = await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'Printer jams' }).expect(400);
    expect(missing.body.message).toContain('Category');
    const { body: categories } = await http().get('/api/categories').set('Cookie', requester.cookie).expect(200);
    const { body: ticket } = await http()
      .post('/api/tickets')
      .set('Cookie', requester.cookie)
      .send({ type: 'incident', title: 'Printer jams', categoryId: categories[0].id })
      .expect(201);

    const cause = await addField('incidents', { label: 'Root cause', type: 'text', states: { resolved: { mandatory: true } } });
    await http().post(`/api/tickets/${ticket.number}/transitions`).set('Cookie', admin).send({ to: 'in_progress' }).expect(200);
    const blocked = await http().post(`/api/tickets/${ticket.number}/transitions`).set('Cookie', admin).send({ to: 'resolved', note: 'Cleared' }).expect(400);
    expect(blocked.body.message).toBe('Required when resolved: Root cause');
    const { body: filled } = await http().patch(`/api/tickets/${ticket.number}`).set('Cookie', admin).send({ custom: { [cause.key]: 'Worn roller' } }).expect(200);
    expect(filled.custom).toEqual({ [cause.key]: 'Worn roller' });
    await http().post(`/api/tickets/${ticket.number}/transitions`).set('Cookie', admin).send({ to: 'resolved', note: 'Cleared' }).expect(200);

    const { body: activity } = await http().get(`/api/tickets/${ticket.number}/activity`).set('Cookie', admin).expect(200);
    expect(activity.some((a: { changes: Record<string, unknown> | null }) => a.changes?.['Root cause'])).toBe(true);
  });

  it('switches a column off: forms drop it, rules stop asking, values stay', async () => {
    const tag = await addField('users', { label: 'Badge number', type: 'text', mandatory: true });
    await http().post('/api/users').set('Cookie', admin).send({ email: `badge-${Date.now()}@example.com`, name: 'No Badge', password: 'test-password-123' }).expect(400);
    await change('users', tag.key, { active: false }).expect(200);
    await http().post('/api/users').set('Cookie', admin).send({ email: `badge-${Date.now()}@example.com`, name: 'No Badge', password: 'test-password-123' }).expect(201);
    await http().post('/api/users').set('Cookie', admin).send({ email: `badge2-${Date.now()}@example.com`, name: 'Badge', password: 'test-password-123', custom: { [tag.key]: '12' } }).expect(400);
  });
});
