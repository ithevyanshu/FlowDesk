import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin, type TestUser } from './helpers.js';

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
