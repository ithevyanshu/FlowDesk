import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { createApp, createUser, joinGroup, signInAdmin, type TestUser } from './helpers.js';

describe('Time tracking (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  let other: TestUser;
  let lead: TestUser;
  let groupId: string;
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'delete' | 'put', path: string, body: object = {}, cookie = agent.cookie) =>
    http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie = agent.cookie) => http().get(`/api${path}`).set('Cookie', cookie);
  const raise = async (title: string): Promise<{ id: string; number: string }> => (await send('post', '/tickets', { type: 'incident', title }, requester.cookie).expect(201)).body;
  const db = () => app.get<Db>(getDrizzleToken());

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [requester, agent, other, lead] = await Promise.all([
      createUser(app, admin),
      createUser(app, admin, ['agent']),
      createUser(app, admin, ['agent']),
      createUser(app, admin, ['agent', 'manager']),
    ]);
    // A group of its own: other tests' groups and people don't show up in the report.
    const { body: group } = await send('post', '/groups', { name: `Time team ${Date.now()}`, managerId: lead.id }, admin).expect(201);
    groupId = group.id;
    await joinGroup(app, admin, group.name, agent.id);
  });
  afterAll(() => app?.close());

  it('logs time on tickets and subtasks, rolled up to the ticket', async () => {
    const t = await raise('Slow share');
    await send('patch', `/tickets/${t.number}`, { assignedGroupId: groupId }).expect(200);
    const { body: sub } = await send('post', `/tickets/${t.number}/subtasks`, { title: 'Check the disk', assignedGroupId: groupId }).expect(201);
    await send('post', `/time/records/${t.number}`, { minutes: 15 }).expect(201);
    const { body: onSub } = await send('post', `/time/records/${sub.number}`, { minutes: 60, note: 'Swapped it', billable: true, workDate: '2026-12-01' });
    expect(onSub.total ?? onSub.message).toBe(60);
    const { body } = await get(`/time/records/${t.number}`).expect(200);
    expect(body).toMatchObject({ total: 75, subtasks: 60, canLog: true, timer: null });
    expect(body.entries.find((e: { subtask: string | null }) => e.subtask)).toMatchObject({ subtask: sub.number, note: 'Swapped it', billable: true, canEdit: true });
    for (const bad of [{ minutes: 0 }, { minutes: 1441 }, { minutes: 5, workDate: '2999-01-01' }]) await send('post', `/time/records/${t.number}`, bad).expect(400);

    // Requesters aren't told.
    await get(`/time/records/${t.number}`, requester.cookie).expect(403);
    await send('post', `/time/records/${t.number}`, { minutes: 5 }, requester.cookie).expect(403);
    await get('/time/report', requester.cookie).expect(403);

    for (const [by, label] of [['group', /^Time team/], ['agent', /./], ['ticket', new RegExp(t.number)]] as const) {
      const { body: report } = await get(`/time/report?by=${by}`).expect(200);
      expect(report.rows.find((r: { label: string }) => label.test(r.label ?? ''))).toMatchObject({ minutes: 75, billable: 60, entries: 2, tickets: 1 });
      expect(report.total.minutes).toBe(75);
    }
    expect((await get('/time/report?by=agent&from=2026-12-01&to=2026-12-01')).body.total.minutes).toBe(60);
    await get('/time/report?from=2026-12-02&to=2026-12-01').expect(400);

    const csv = await get('/export/time?format=csv&by=ticket').expect(200);
    expect(csv.text).toContain(`${t.number},Slow share,75,60,2`);
    const xml = await get('/export/time?format=xml').buffer(true).parse((res, done) => {
      let data = '';
      res.on('data', (c: Buffer) => (data += c.toString()));
      res.on('end', () => done(null, data));
    });
    expect(xml.body).toContain('Swapped it');
  });

  it('lets people correct their own for 7 days, and their manager any time', async () => {
    const t = await raise('Broken dock');
    const entry = async (): Promise<{ id: string }> => (await send('post', `/time/records/${t.number}`, { minutes: 30 }).expect(201)).body.entries[0];
    const mine = await entry();
    await send('patch', `/time/entries/${mine.id}`, { minutes: 45 }).expect(200);
    await send('patch', `/time/entries/${mine.id}`, { minutes: 5 }, other.cookie).expect(403);
    await db().execute(sql`update time_entries set created_at = now() - interval '8 days' where id = ${mine.id}`);
    await send('patch', `/time/entries/${mine.id}`, { minutes: 50 }).expect(403);
    await send('delete', `/time/entries/${mine.id}`).expect(403);
    await send('patch', `/time/entries/${mine.id}`, { minutes: 50 }, lead.cookie).expect(200);
    expect((await get(`/time/records/${t.number}`, lead.cookie)).body.entries[0]).toMatchObject({ minutes: 50, canEdit: true });
    await send('delete', `/time/entries/${mine.id}`, {}, lead.cookie).expect(200);
    // Someone else's report doesn't hold it; a manager's holds everyone's.
    await entry();
    expect((await get('/time/report', other.cookie)).body).toMatchObject({ rows: [], everyone: false });
    expect((await get('/time/report?by=agent', lead.cookie)).body.rows.length).toBeGreaterThan(0);
  });

  it('keeps one timer per person running until it is stopped', async () => {
    const [a, b] = [await raise('No sound'), await raise('No picture')];
    await send('post', '/time/timer', { record: a.number }).expect(200);
    expect((await send('post', '/time/timer', { record: b.number }).expect(409)).body.message).toContain(a.number);
    expect((await get(`/time/records/${b.number}`)).body.timer.record).toBe(a.number);
    await db().execute(sql`update timers set started_at = now() - interval '25 minutes' where user_id = ${agent.id}`);
    const stops = await Promise.all([send('post', '/time/timer/stop', { note: 'Drivers' }), send('post', '/time/timer/stop', {})]);
    expect(stops.map((r) => r.status).sort((x, y) => x - y)).toEqual([200, 409]);
    expect((await get(`/time/records/${a.number}`)).body).toMatchObject({ total: 25, timer: null });
    await send('post', '/time/timer', { record: b.number }).expect(200);
    await db().execute(sql`update timers set started_at = now() - interval '2 days' where user_id = ${agent.id}`);
    await send('post', '/time/timer/stop', {}).expect(400);
    await send('delete', '/time/timer').expect(204);
    expect((await get(`/time/records/${b.number}`)).body).toMatchObject({ total: 0, timer: null });
  });

  it('can ask for time before a ticket is resolved', async () => {
    // In a workspace of its own: the setting would hold up other tests' tickets.
    const tag = Date.now();
    const signup = await http()
      .post('/api/signup')
      .send({ organisation: { name: `Time ${tag}`, kind: 'company' }, admin: { name: 'Tia', email: `tia${tag}@example.com`, password: 'correct horse battery' } })
      .expect(201);
    const cookie = (signup.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
    expect((await send('patch', '/organisation', { requireTime: true }, cookie).expect(200)).body.requireTime).toBe(true);
    const { body: t } = await send('post', '/tickets', { type: 'incident', title: 'Needs a fix' }, cookie).expect(201);
    const { body: groups } = await get('/groups', cookie);
    await send('patch', `/tickets/${t.number}`, { assignedGroupId: groups[0].id }, cookie).expect(200);
    await send('post', `/tickets/${t.number}/transitions`, { to: 'in_progress' }, cookie).expect(200);
    expect((await send('post', `/tickets/${t.number}/transitions`, { to: 'resolved', note: 'Done' }, cookie).expect(409)).body.message).toContain('Log the time');
    expect((await get(`/tickets/${t.number}`, cookie)).body.needsTime).toBe(true);
    await send('post', `/time/records/${t.number}`, { minutes: 10 }, cookie).expect(201);
    await send('post', `/tickets/${t.number}/transitions`, { to: 'resolved', note: 'Done' }, cookie).expect(200);
  });
});
