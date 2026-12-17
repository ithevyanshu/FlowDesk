import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, signIn, signInAdmin } from './helpers.js';

const cookieOf = (res: request.Response) =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-sid='))!
    .split(';')[0];

describe('Workspaces (e2e)', () => {
  let app: INestApplication<App>;
  let first: string; // the seeded workspace's admin
  let second: string; // a workspace that signs up here
  const owner = { name: 'Priya Owner', email: `owner-${randomUUID()}@example.com`, password: 'owner-password-123' };

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    first = await signInAdmin(app);
  });

  afterAll(() => app?.close());

  it('says sign-up is open', () => http().get('/api/signup').expect(200, { open: true }));

  it('makes a workspace with its defaults and signs its admin in', async () => {
    const res = await http()
      .post('/api/signup')
      .send({ organisation: { name: 'Second Desk Ltd', kind: 'company' }, admin: owner, timeZone: 'Europe/London' })
      .expect(201);
    expect(res.body).toMatchObject({ email: owner.email, roles: expect.arrayContaining(['admin']) });
    expect(res.body.access.incidents.read).toBe(true);
    second = cookieOf(res);

    const org = await http().get('/api/organisation').set('Cookie', second).expect(200);
    expect(org.body).toMatchObject({ name: 'Second Desk Ltd', kind: 'company' });
    const groups = await http().get('/api/groups').set('Cookie', second).expect(200);
    expect(groups.body.map((g: { name: string }) => g.name)).toContain('Service Desk');
    const slas = await http().get('/api/sla-definitions').set('Cookie', second).expect(200);
    expect(slas.body).toHaveLength(4);
    // Signing in again finds the workspace from the email.
    await signIn(app, owner.email, owner.password);
  });

  it('refuses an email that already has an account, in any workspace', async () => {
    await http()
      .post('/api/signup')
      .send({ organisation: { name: 'Copycat', kind: 'individual' }, admin: { ...owner, name: 'Someone' } })
      .expect(409);
    await http()
      .post('/api/signup')
      .send({ organisation: { name: 'Copycat', kind: 'individual' }, admin: { ...owner, email: process.env.SEED_ADMIN_EMAIL } })
      .expect(409);
  });

  it('starts one person on their own with one queue', async () => {
    const res = await http()
      .post('/api/signup')
      .send({ organisation: { name: 'Solo IT', kind: 'individual' }, admin: { name: 'Solo', email: `solo-${randomUUID()}@example.com`, password: 'solo-password-1234' } })
      .expect(201);
    const groups = await http().get('/api/groups').set('Cookie', cookieOf(res)).expect(200);
    expect(groups.body.map((g: { name: string }) => g.name)).toEqual(['Service Desk']);
  });

  it('keeps each workspace’s records to itself', async () => {
    // A ticket in the first workspace, and one in the second: numbers count per workspace.
    const mine = await http().post('/api/tickets').set('Cookie', first).send({ type: 'incident', title: 'First desk printer', description: 'Jammed' }).expect(201);
    const theirs = await http().post('/api/tickets').set('Cookie', second).send({ type: 'incident', title: 'Second desk VPN', description: 'Down' }).expect(201);
    expect(theirs.body.number).toBe('INC0001001');

    // Neither sees the other's ticket, by id or by number, in a list or a search.
    await http().get(`/api/tickets/${mine.body.id}`).set('Cookie', second).expect(404);
    await http().get(`/api/tickets/${theirs.body.id}`).set('Cookie', first).expect(404);
    // The same number in the first workspace is the first workspace's own ticket.
    const sameNumber = await http().get(`/api/tickets/${theirs.body.number}`).set('Cookie', first);
    if (sameNumber.status === 200) expect(sameNumber.body.id).not.toBe(theirs.body.id);
    else expect(sameNumber.status).toBe(404);
    const listed = await http().get('/api/tickets?pageSize=100').set('Cookie', second).expect(200);
    expect(listed.body.items.map((t: { id: string }) => t.id)).toEqual([theirs.body.id]);
    const searched = await http().get('/api/tickets?q=printer').set('Cookie', second).expect(200);
    expect(searched.body.total).toBe(0);

    // Or anyone, any group, category, article, rule or definition of the other.
    const users = await http().get('/api/users').set('Cookie', second).expect(200);
    expect(users.body.map((u: { email: string }) => u.email)).toEqual([owner.email]);
    const firstGroups = (await http().get('/api/groups').set('Cookie', first).expect(200)).body as { id: string }[];
    const secondGroups = (await http().get('/api/groups').set('Cookie', second).expect(200)).body as { id: string }[];
    expect(firstGroups.some((g) => secondGroups.some((s) => s.id === g.id))).toBe(false);
    await http().patch(`/api/groups/${firstGroups[0].id}`).set('Cookie', second).send({ description: 'Mine now' }).expect(404);
    await http().put(`/api/groups/${firstGroups[0].id}/members/${theirs.body.requester.id}`).set('Cookie', second).expect(400);
    const rules = (await http().get('/api/acl-rules').set('Cookie', first).expect(200)).body.rules as { id: string }[];
    await http().get(`/api/acl-rules/${rules[0].id}`).set('Cookie', second).expect(404);

    // Assigning to someone from the other workspace is refused.
    const firstUsers = (await http().get('/api/users').set('Cookie', first).expect(200)).body as { id: string }[];
    await http().patch(`/api/tickets/${theirs.body.id}`).set('Cookie', second).send({ assigneeId: firstUsers[0].id }).expect(400);

    // Reports count their own tickets only.
    const report = await http().get('/api/reports/summary').set('Cookie', second).expect(200);
    const opened = report.body.trend.reduce((n: number, b: { created: number }) => n + b.created, 0);
    expect(opened).toBe(1);
  });

  it('lets an admin rename their workspace, and no one else', async () => {
    await http().patch('/api/organisation').set('Cookie', second).send({ name: 'Second Desk Group' }).expect(200);
    expect((await http().get('/api/organisation').set('Cookie', first).expect(200)).body.name).not.toBe('Second Desk Group');
    const res = await http().post('/api/users').set('Cookie', second).send({ email: `r-${randomUUID()}@example.com`, name: 'R', password: 'requester-pass-123' }).expect(201);
    const requester = await signIn(app, res.body.email, 'requester-pass-123');
    await http().patch('/api/organisation').set('Cookie', requester).send({ name: 'Mine' }).expect(403);
  });
});
