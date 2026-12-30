import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { savedReports, tickets, users } from '../src/database/schema.js';
import { SavedReportsService } from '../src/saved-reports/saved-reports.service.js';
import { createApp, createUser, deliverEmails, mailbox, signUp, type TestUser } from './helpers.js';

/** Reports people make: what they show, to whom, and the emails. */
describe('Saved reports (e2e)', () => {
  let app: INestApplication<App>;
  let db: Db;
  let service: SavedReportsService;
  let admin: string;
  let adminId: string;
  let agent: TestUser;
  let manager: TestUser;
  let requester: TestUser;
  let other: string;
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'put' | 'patch' | 'delete', path: string, body?: object, cookie = agent.cookie) => http()[method](`/api/${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie = agent.cookie) => http().get(`/api/${path}`).set('Cookie', cookie);
  const list = { table: 'incidents', kind: 'list', columns: ['number', 'title', 'priority', 'status'], sort: { key: 'priority', dir: 'asc' } };
  const summary = { table: 'incidents', kind: 'summary', groupBy: 'priority' };
  const save = async (over: object = {}, cookie = agent.cookie) => (await send('post', 'saved-reports', { name: `Report ${randomUUID().slice(0, 6)}`, definition: list, ...over }, cookie).expect(201)).body as { id: string; name: string };
  const preview = (definition: object, cookie = agent.cookie) => send('post', 'saved-reports/preview', definition, cookie);
  const workspace = async () => {
    const run = randomUUID().slice(0, 8);
    const email = `reports-${run}@example.com`;
    const res = await signUp(app, { organisation: { name: `Reports ${run}`, kind: 'company' }, admin: { name: 'Reports Admin', email, password: 'reports-password-123' } });
    return { email, cookie: ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0] };
  };

  beforeAll(async () => {
    app = await createApp();
    db = app.get(getDrizzleToken());
    service = app.get(SavedReportsService);
    const mine = await workspace();
    admin = mine.cookie;
    adminId = (await db.select({ id: users.id }).from(users).where(eq(users.email, mine.email)))[0].id;
    other = (await workspace()).cookie;
    [agent, manager, requester] = [await createUser(app, admin, ['agent']), await createUser(app, admin, ['manager']), await createUser(app, admin, ['requester'])];
    for (const [title, priority] of [
      ['Low one', 'P4'],
      ['Printer on fire', 'P1'],
      ['Another urgent one', 'P1'],
    ])
      await send('post', 'tickets', { type: 'incident', title, priority }).expect(201);
  });
  afterAll(() => app?.close());

  it('lists chosen columns in order, and counts by a column', async () => {
    const { body: rows } = await preview({ ...list, conditions: 'priority=P1^ORpriority=P4' }).expect(200);
    expect(rows.columns.map((c: { label: string }) => c.label)).toEqual(['Number', 'Title', 'Priority', 'Status']);
    expect(rows.rows.map((r: { cells: string[] }) => r.cells[2])).toEqual(['P1', 'P1', 'P4']);
    expect(rows.rows[0]).toMatchObject({ ref: expect.stringMatching(/^INC/), cells: expect.arrayContaining(['New']) });
    const { body: counts } = await preview(summary).expect(200);
    expect(counts).toMatchObject({ kind: 'summary', by: 'Priority', measure: 'Records', total: 3, rows: [{ label: 'P1', value: 2 }, { label: 'P4', value: 1 }] });
    const { body: people } = await preview({ ...summary, groupBy: 'requester' }).expect(200);
    expect(people.rows[0].label).toBe(agent.name);
  });

  it('groups dates by month and averages the hours to resolve', async () => {
    const [first, second] = await db.select().from(tickets).where(eq(tickets.createdById, agent.id));
    await db.update(tickets).set({ createdAt: new Date('2026-10-31T20:00:00Z'), resolvedAt: new Date('2026-11-01T06:00:00Z') }).where(eq(tickets.id, first.id));
    await db.update(tickets).set({ createdAt: new Date('2026-11-05T10:00:00Z'), resolvedAt: new Date('2026-11-05T14:00:00Z') }).where(eq(tickets.id, second.id));
    const { body } = await preview({ ...summary, groupBy: 'created_at', period: 'month', measure: 'average', measureOf: 'hours_to_resolve', conditions: 'openedBEFORE2026-12-01' }).expect(200);
    // 1:30 on 1 November in India.
    expect(body).toMatchObject({ measure: 'Average hours to resolve', rows: [{ label: expect.stringContaining('2026'), value: 7, count: 2 }] });
    await preview({ ...summary, measure: 'sum', measureOf: 'title' }).expect(400);
    await preview({ ...list, columns: ['password_hash'] }).expect(400);
    await preview({ ...list, conditions: 'nonsense=1' }).expect(400);
  });

  it('is private until shared, and runs as whoever reads it', async () => {
    const { id } = await save();
    await get(`saved-reports/${id}`, manager.cookie).expect(404);
    await get(`saved-reports/${id}/result`, admin).expect(404);
    await get('saved-reports', requester.cookie).expect(403);
    await preview(list, requester.cookie).expect(403);
    await send('put', `saved-reports/${id}`, { name: 'Shared now', definition: list, shared: true }).expect(200);
    await get(`saved-reports/${id}/result`, manager.cookie).expect(200);
    await get(`saved-reports/${id}/result`, other).expect(404);
    await get(`saved-reports/${id}/csv`, other).expect(404);
    await send('put', `saved-reports/${id}`, { name: 'Taken', definition: list, shared: true }, manager.cookie).expect(403);
    await send('delete', `saved-reports/${id}`, undefined, manager.cookie).expect(403);
    // A viewer of incidents can't read contacts through someone else's report.
    const viewer = await createUser(app, admin, ['asset_manager']);
    const { body } = await get(`saved-reports/${id}/result`, viewer.cookie);
    expect(JSON.stringify(body)).not.toContain('Printer on fire');
    const csv = await get(`saved-reports/${id}/csv`, manager.cookie).expect(200);
    expect(csv.headers['content-disposition']).toContain('Shared-now.csv');
    expect(csv.text).toContain('Printer on fire');
    await send('delete', `saved-reports/${id}`, undefined, admin).expect(204);
  });

  it('emails each person what they can see, once per time due, until they stop it', async () => {
    const schedule = { every: 'day', hour: 9, userIds: [agent.id, manager.id] };
    await send('post', 'saved-reports', { name: 'To a requester', definition: list, schedule: { ...schedule, userIds: [requester.id] } }).expect(400);
    const { id, name } = await save({ schedule });
    await service.sendDue();
    await deliverEmails(app);
    const mails = (to: string) => mailbox(app).filter({ to }).filter((m) => m.subject === name);
    expect(mails(agent.email)).toHaveLength(0);
    const due = () => db.update(savedReports).set({ nextRunAt: new Date(Date.now() - 1000) }).where(eq(savedReports.id, id));
    await due();
    await service.sendDue();
    await service.sendDue();
    await deliverEmails(app);
    expect(mails(agent.email)).toHaveLength(1);
    expect(mails(manager.email)).toHaveLength(1);
    expect(mails(manager.email)[0].html).toContain('Printer on fire');
    // Private, but whoever is sent it can open it.
    const { body } = await get(`saved-reports/${id}`, manager.cookie).expect(200);
    expect(body).toMatchObject({ sentToMe: true, canChange: false, schedule: null });
    await send('post', `saved-reports/${id}/stop-sending-me`, {}, manager.cookie).expect(204);
    await get(`saved-reports/${id}`, manager.cookie).expect(404);
    await due();
    await service.sendDue();
    await deliverEmails(app);
    expect(mails(manager.email)).toHaveLength(1);
    expect(mails(agent.email)).toHaveLength(2);
  });

  it('says on the report why it couldn’t be sent, and an admin can take over one whose maker left', async () => {
    const leaver = await createUser(app, admin, ['agent']);
    const { id, name } = await save({ shared: true, schedule: { every: 'week', weekday: 1, hour: 8, userIds: [agent.id] } }, leaver.cookie);
    await db.update(users).set({ active: false }).where(eq(users.id, leaver.id));
    await db.update(savedReports).set({ nextRunAt: new Date(Date.now() - 1000) }).where(eq(savedReports.id, id));
    await service.sendDue();
    await deliverEmails(app);
    expect(mailbox(app).filter({ to: agent.email }).filter((m) => m.subject === name)).toHaveLength(0);
    expect((await get(`saved-reports/${id}`, admin).expect(200)).body.lastError).toContain('doesn’t work here');
    const { body } = await send('put', `saved-reports/${id}`, { name, definition: list, shared: true }, admin).expect(200);
    expect(body).toMatchObject({ ownerId: adminId, lastError: null });
  });
});
