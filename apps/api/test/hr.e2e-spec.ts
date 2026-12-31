import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { employeeCorrections, employeePrivate, users } from '../src/database/schema.js';
import { createApp, createUser, signIn, type TestUser, signUp } from './helpers.js';

const cookieOf = (res: request.Response) =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-sid='))!
    .split(';')[0];

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
/** Every HR route, and who it's for. One that isn't here fails the first test. */
const FOR_HR = [
  'POST /api/hr/employees',
  'POST /api/hr/employees/import',
  'POST /api/hr/employees/from-accounts',
  'PATCH /api/hr/employees/:ref',
  'PATCH /api/hr/employees/:ref/private',
  'POST /api/hr/departments',
  'PATCH /api/hr/departments/:id',
  'DELETE /api/hr/departments/:id',
  'GET /api/hr/corrections',
  'PATCH /api/hr/corrections/:id',
  'GET /api/hr/accounts',
  'GET /api/hr/people',
  'PUT /api/hr/people/:id',
  'DELETE /api/hr/people/:id',
  'GET /api/hr/log',
  'GET /api/hr/settings',
  'PATCH /api/hr/settings',
  'GET /api/hr/calendars',
  'POST /api/hr/calendars',
  'PUT /api/hr/calendars/:id/holidays/:day',
  'DELETE /api/hr/calendars/:id/holidays/:day',
  'POST /api/hr/leave/types',
  'POST /api/hr/leave/types/starter',
  'PATCH /api/hr/leave/types/:id',
  'GET /api/hr/leave/report',
  'POST /api/hr/leave/opening',
  'POST /api/hr/employees/:ref/leave',
  'GET /api/hr/checklists',
  'POST /api/hr/checklists',
  'POST /api/hr/checklists/starter',
  'PUT /api/hr/checklists/:id',
  'DELETE /api/hr/checklists/:id',
  'GET /api/hr/groups',
  'POST /api/hr/employees/:ref/checklists',
  'POST /api/hr/employees/:ref/reports',
  'PATCH /api/hr/documents/:id',
  'DELETE /api/hr/documents/:id',
  'GET /api/hr/retention',
  'DELETE /api/hr/employees/:ref',
  'POST /api/hr/attendance/import',
  'PUT /api/hr/employees/:ref/attendance/:day',
  'GET /api/hr/payroll/inputs',
  'GET /api/hr/payroll/inputs/file',
  'GET /api/hr/payslips',
  'POST /api/hr/payslips',
  'POST /api/hr/openings',
  'PATCH /api/hr/openings/:id',
  'DELETE /api/hr/candidates/:id',
  'PUT /api/hr/candidates/:id/offer',
  'POST /api/hr/candidates/:id/offer/answer',
  'POST /api/hr/candidates/:id/hire',
  'GET /api/hr/reviews/cycles',
  'POST /api/hr/reviews/cycles',
  'GET /api/hr/reviews/cycles/:id',
  'POST /api/hr/reviews/cycles/:id/close',
  'GET /api/hr/payroll/components',
  'POST /api/hr/payroll/components',
  'PUT /api/hr/payroll/components/:id',
  'GET /api/hr/payroll/rates',
  'POST /api/hr/payroll/rates',
  'DELETE /api/hr/payroll/rates/:id',
  'PUT /api/hr/employees/:ref/salary',
  'GET /api/hr/payroll/runs',
  'POST /api/hr/payroll/runs',
  'GET /api/hr/payroll/runs/:id',
  'DELETE /api/hr/payroll/runs/:id',
  'POST /api/hr/payroll/runs/:id/calculate',
  'POST /api/hr/payroll/runs/:id/finish',
  'POST /api/hr/payroll/runs/:id/extras',
  'DELETE /api/hr/payroll/runs/:id/extras/:extraId',
  'GET /api/hr/payroll/runs/:id/reports/:kind',
];
/** Open to everyone inside; OWN_ONLY are refused on someone else's record. */
const FOR_ALL = ['GET /api/hr/me', 'GET /api/hr/employees', 'GET /api/hr/employees/:ref', 'GET /api/hr/chart', 'GET /api/hr/departments', 'GET /api/hr/me/corrections', 'POST /api/hr/me/corrections',
  // Leave: whose they get is tried in hr-leave.e2e-spec.ts.
  'GET /api/hr/leave', 'POST /api/hr/leave', 'GET /api/hr/leave/mine', 'POST /api/hr/leave/preview', 'GET /api/hr/leave/calendar', 'PUT /api/hr/leave/stand-in', 'GET /api/hr/leave/types',
  'POST /api/hr/leave/:id/decide', 'POST /api/hr/leave/:id/cancel',
  // Tasks and files: hr-moves.e2e-spec.ts.
  'GET /api/hr/tasks', 'PATCH /api/hr/tasks/:id', 'GET /api/hr/documents/:id/file',
  // hr-attendance.e2e-spec.ts
  'GET /api/hr/attendance/mine', 'POST /api/hr/attendance/check', 'GET /api/hr/attendance/corrections', 'POST /api/hr/attendance/corrections', 'POST /api/hr/attendance/corrections/:id/decide', 'GET /api/hr/attendance/summary',
  // hr-hiring.e2e-spec.ts
  'GET /api/hr/openings', 'GET /api/hr/openings/:id', 'POST /api/hr/openings/:id/candidates', 'GET /api/hr/candidates/:id', 'PATCH /api/hr/candidates/:id', 'GET /api/hr/candidates/:id/cv', 'POST /api/hr/candidates/:id/stage', 'POST /api/hr/candidates/:id/notes', 'POST /api/hr/candidates/:id/interviews',
  'GET /api/hr/interviews/mine', 'POST /api/hr/interviews/:id/cancel', 'POST /api/hr/interviews/:id/feedback',
  // hr-reviews.e2e-spec.ts
  'POST /api/hr/employees/:ref/goals', 'PATCH /api/hr/goals/:id', 'DELETE /api/hr/goals/:id', 'GET /api/hr/reviews/mine', 'GET /api/hr/reviews/:id', 'PUT /api/hr/reviews/:id/self', 'PUT /api/hr/reviews/:id/manager', 'POST /api/hr/reviews/:id/read',
  // hr-payroll.e2e-spec.ts
  'GET /api/hr/payslips/mine', 'GET /api/hr/payslips/:id',
];
const OWN_ONLY = ['GET /api/hr/employees/:ref/private', 'GET /api/hr/employees/:ref/assets', 'GET /api/hr/employees/:ref/log', 'GET /api/hr/employees/:ref/leave',
  'GET /api/hr/employees/:ref/checklists', 'GET /api/hr/employees/:ref/handover', 'GET /api/hr/employees/:ref/documents', 'POST /api/hr/employees/:ref/documents', 'GET /api/hr/employees/:ref/attendance', 'GET /api/hr/employees/:ref/salary', 'GET /api/hr/employees/:ref/goals', 'GET /api/hr/employees/:ref/reviews'];

const PRIVATE = { dateOfBirth: '1994-02-11', homeAddress: '7 Test Lane', emergencyName: 'Kin', bankAccount: '123456789012', bankIfsc: 'TEST0123456', pan: 'ABCDE1234F', uan: '100200300400' };
const EMPLOYMENT = ['type', 'status', 'joinedOn', 'probationEndsOn', 'lastWorkingDay'];

describe('Employee records (e2e)', () => {
  let app: INestApplication<App>;
  let db: Db;
  let admin: string;
  let adminId: string;
  let other: string;
  let hr: TestUser;
  let boss: TestUser;
  let lead: TestUser;
  let worker: TestUser;
  let colleague: TestUser;
  let agent: TestUser;
  const numbers: Record<'boss' | 'lead' | 'worker' | 'colleague', string> = {} as never;
  const run = randomUUID().slice(0, 8);
  const keyBefore = process.env.SECRETS_KEY;
  const http = () => request(app.getHttpServer());
  const send = (method: Method, path: string, body: object | undefined, cookie: string) => http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie: string) => http().get(`/api${path}`).set('Cookie', cookie);
  const workspace = async (who: string) =>
    cookieOf(
      await signUp(app, { organisation: { name: `${who} ${run}`, kind: 'company' }, admin: { name: `${who} Admin`, email: `${who.toLowerCase()}-${run}@example.com`, password: 'people-password-123' }, timeZone: 'Asia/Kolkata' }),
    );
  const employee = async (name: string, body: object = {}) => (await send('post', '/hr/employees', { name: `${name} ${run}`, ...body }, hr.cookie).expect(201)).body;

  beforeAll(async () => {
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    app = await createApp();
    db = app.get(getDrizzleToken());
    [admin, other] = [await workspace('People'), await workspace('Elsewhere')];
    adminId = (await get('/me', admin)).body.id;
    [hr, boss, lead, worker, colleague, agent] = await Promise.all(
      [['requester'], ['manager'], ['requester'], ['requester'], ['requester'], ['agent']].map((roles) => createUser(app, admin, roles as never)),
    );
  });
  afterAll(async () => {
    if (keyBefore === undefined) delete process.env.SECRETS_KEY;
    else process.env.SECRETS_KEY = keyBefore;
    await app?.close();
  });

  it('is off until an admin turns it on and names who works in HR', async () => {
    expect((await get('/me', admin)).body.hrEnabled).toBe(false);
    for (const cookie of [admin, hr.cookie]) await get('/hr/employees', cookie).expect(403);
    await send('patch', '/organisation', { hrEnabled: true, firstHrUserId: hr.id }, agent.cookie).expect(403);
    expect((await send('patch', '/organisation', { hrEnabled: true }, admin).expect(400)).body.message).toMatch(/Choose who works in HR/);
    await send('patch', '/organisation', { hrEnabled: true, firstHrUserId: hr.id }, admin).expect(200);
    expect((await get('/me', hr.cookie)).body).toMatchObject({ hrEnabled: true, roles: ['requester', 'hr'] });
    expect((await get('/hr/me', hr.cookie).expect(200)).body).toMatchObject({ hr: true, number: null });
    expect((await get('/hr/me', admin).expect(200)).body).toMatchObject({ hr: false });
    // The other workspace's stays off.
    await get('/hr/employees', other).expect(403);
  });

  it('gives no admin a way to the HR role', async () => {
    await send('patch', '/organisation', { firstHrUserId: adminId }, admin).expect(409);
    await send('patch', `/users/${adminId}`, { roles: ['admin', 'hr'] }, admin).expect(400);
    await send('post', '/users', { name: 'Sneak', email: `sneak-${run}@example.com`, password: 'people-password-123', roles: ['hr'] }, admin).expect(400);
    const file = await send('post', '/users/import', { csv: `name,email,roles\nSneak,sneak-${run}@example.com,hr\n`, dryRun: false }, admin).expect(200);
    expect(file.body).toMatchObject({ ok: false, created: [] });
    await send('put', `/hr/people/${adminId}`, {}, admin).expect(403);
    await send('post', '/acl-rules', { table: 'users', operation: 'read', roles: ['hr'], condition: 'all' }, admin).expect(400);
    // Nor to someone who has it: a password they know would do as well.
    await send('post', `/users/${hr.id}/reset-password`, {}, admin).expect(403);
    await send('patch', `/users/${hr.id}`, { password: 'people-password-456' }, admin).expect(403);
    await signIn(app, hr.email, hr.password);
    // Saving their account keeps the role, and the last one in HR can't be switched off.
    await send('patch', `/users/${hr.id}`, { name: 'Test HR', roles: ['requester'] }, admin).expect(200);
    expect((await get('/me', hr.cookie)).body.roles).toEqual(['requester', 'hr']);
    await send('patch', `/users/${hr.id}`, { active: false }, admin).expect(400);
    await send('delete', `/hr/people/${hr.id}`, undefined, hr.cookie).expect(400);
  });

  it('adds employees with numbers, departments and reporting lines', async () => {
    const department = (await send('post', '/hr/departments', { name: 'Engineering' }, hr.cookie).expect(201)).body;
    await send('post', '/hr/departments', { name: 'engineering' }, hr.cookie).expect(409);
    const top = await employee('Boss', { userId: boss.id, jobTitle: 'Director', workEmail: 'BOSS@People.example' });
    expect(top).toMatchObject({ number: 'EMP0001001', workEmail: 'boss@people.example', status: 'active', account: { id: boss.id } });
    const middle = await employee('Lead', { userId: lead.id, manager: top.number, departmentId: department.id });
    const low = await employee('Worker', { userId: worker.id, manager: middle.number, departmentId: department.id, joinedOn: '2025-04-01', probationEndsOn: '2025-10-01' });
    const aside = await employee('Colleague', { userId: colleague.id });
    Object.assign(numbers, { boss: top.number, lead: middle.number, worker: low.number, colleague: aside.number });
    expect(low).toMatchObject({ manager: { number: middle.number }, department: { name: 'Engineering' }, canEdit: true, seesPrivate: true });
    // One record per account and per address; no customers or strangers; dates in order.
    await send('post', '/hr/employees', { name: 'Twice', userId: worker.id }, hr.cookie).expect(409);
    await send('post', '/hr/employees', { name: 'Twice', workEmail: 'boss@people.example' }, hr.cookie).expect(409);
    await send('post', '/hr/employees', { name: 'Stranger', userId: (await get('/me', other)).body.id }, hr.cookie).expect(400);
    await send('patch', `/hr/employees/${low.number}`, { probationEndsOn: '2025-01-01' }, hr.cookie).expect(400);
    await send('patch', `/hr/employees/${low.number}`, { status: 'left' }, hr.cookie).expect(400);
    await send('delete', `/hr/departments/${department.id}`, undefined, hr.cookie).expect(409);
  });

  it('refuses reporting lines that go round', async () => {
    for (const manager of [numbers.boss, numbers.lead, numbers.worker]) await send('patch', `/hr/employees/${numbers.boss}`, { manager }, hr.cookie).expect(400);
    // Two changes at once that would each be fine alone.
    const [x, y] = [await employee('X'), await employee('Y')];
    const both = await Promise.all([send('patch', `/hr/employees/${x.number}`, { manager: y.number }, hr.cookie), send('patch', `/hr/employees/${y.number}`, { manager: x.number }, hr.cookie)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it('keeps private details encrypted, and shows them to the employee and HR only', async () => {
    await send('patch', `/hr/employees/${numbers.worker}/private`, PRIVATE, hr.cookie).expect(200);
    await send('patch', `/hr/employees/${numbers.worker}/private`, { pan: 'nope' }, hr.cookie).expect(400);
    await send('patch', `/hr/employees/${numbers.worker}/private`, { aadhaar: '1' }, hr.cookie).expect(400);
    const [stored] = await db.select().from(employeePrivate);
    for (const value of Object.values(PRIVATE)) expect(stored.data).not.toContain(value);
    expect((await get(`/hr/employees/${numbers.worker}/private`, worker.cookie).expect(200)).body).toEqual(PRIVATE);
    const byHr = await get(`/hr/employees/${numbers.worker}/private`, hr.cookie).expect(200);
    expect(byHr.body).toEqual(PRIVATE);
    expect(byHr.headers['cache-control']).toBe('no-store');
    for (const cookie of [admin, boss.cookie, lead.cookie, colleague.cookie, agent.cookie]) {
      const res = await get(`/hr/employees/${numbers.worker}/private`, cookie).expect(403);
      expect(JSON.stringify(res.body)).not.toContain(PRIVATE.pan);
      await get(`/hr/employees/${numbers.worker}/log`, cookie).expect(403);
    }
    // One field changes and another is cleared; the rest stay.
    await send('patch', `/hr/employees/${numbers.worker}/private`, { homeAddress: '8 Test Lane', uan: '' }, hr.cookie).expect(200);
    const { uan: _uan, ...left } = PRIVATE;
    expect((await get(`/hr/employees/${numbers.worker}/private`, worker.cookie)).body).toEqual({ ...left, homeAddress: '8 Test Lane' });
  });

  it('writes down who opened private details, never what they say', async () => {
    const seen = (await get(`/hr/employees/${numbers.worker}/log`, worker.cookie).expect(200)).body as { action: string; actor: string; changes: object }[];
    // Their own look isn't in it, HR's is; and an edit of the record itself is for HR.
    expect(seen.map((e) => e.action)).toEqual(['private_changed', 'private_opened', 'private_changed']);
    expect(seen[1].actor).toBe('Test HR');
    expect(Object.keys(seen[0].changes).sort()).toEqual(['homeAddress', 'uan']);
    const all = JSON.stringify((await get(`/hr/employees/${numbers.worker}/log`, hr.cookie).expect(200)).body);
    expect(all).toContain('created');
    for (const value of [...Object.values(PRIVATE), '8 Test Lane']) expect(all).not.toContain(value);
    // An admin can still reset an employee's password, but not without a trace.
    await send('post', `/users/${colleague.id}/reset-password`, {}, admin).expect(200);
    expect((await get(`/hr/employees/${numbers.colleague}/log`, hr.cookie)).body[0]).toMatchObject({ action: 'password_reset', actor: 'People Admin' });
  });

  it('shows employment details to the person, everyone above them and HR', async () => {
    const seenBy = async (cookie: string) => (await get(`/hr/employees/${numbers.worker}`, cookie).expect(200)).body;
    for (const cookie of [hr.cookie, worker.cookie, lead.cookie, boss.cookie]) expect(await seenBy(cookie)).toMatchObject({ joinedOn: '2025-04-01', type: 'permanent' });
    for (const cookie of [admin, agent.cookie]) {
      const row = await seenBy(cookie);
      expect(row).toMatchObject({ number: numbers.worker, canEdit: false, seesPrivate: false, manager: { number: numbers.lead } });
      for (const key of [...EMPLOYMENT, 'account', 'userId']) expect(row).not.toHaveProperty(key);
    }
    // Managers see down, not up or across.
    expect((await get(`/hr/employees/${numbers.boss}`, lead.cookie)).body).not.toHaveProperty('joinedOn');
    expect((await seenBy(lead.cookie)).seesPrivate).toBe(false);
    const list = async (query: string, cookie: string) => (await get(`/hr/employees?pageSize=100${query}`, cookie).expect(200)).body.items as Record<string, unknown>[];
    expect((await list('&scope=team', boss.cookie)).map((e) => e.number).sort()).toEqual([numbers.lead, numbers.worker]);
    expect(await list('&scope=team', worker.cookie)).toEqual([]);
    expect(await list('&scope=team', admin)).toEqual([]);
    for (const row of await list('', admin)) for (const key of EMPLOYMENT) expect(row).not.toHaveProperty(key);
    expect((await get('/hr/me', boss.cookie)).body).toMatchObject({ hr: false, number: numbers.boss, team: 2 });
  });

  it('hides people who have left or not started from everyone but HR', async () => {
    const [gone, soon] = [await employee('Gone', { status: 'left', lastWorkingDay: '2026-01-31' }), await employee('Soon', { joinedOn: '2999-01-01' })];
    for (const { number } of [gone, soon]) {
      await get(`/hr/employees/${number}`, admin).expect(404);
      await get(`/hr/employees/${number}`, hr.cookie).expect(200);
    }
    const names = async (query: string, cookie: string) => (await get(`/hr/employees?pageSize=100&q=${run}${query}`, cookie)).body.items.map((e: { number: string }) => e.number);
    expect(await names('&status=all', admin)).not.toEqual(expect.arrayContaining([gone.number]));
    expect(await names('', admin)).not.toEqual(expect.arrayContaining([soon.number]));
    expect(await names('&status=left', hr.cookie)).toEqual([gone.number]);
    const chart = (await get('/hr/chart', admin).expect(200)).body as { number: string; managerId: string | null }[];
    expect(chart.map((e) => e.number)).toEqual(expect.arrayContaining([numbers.boss, numbers.worker]));
    expect(chart.some((e) => [gone.number, soon.number].includes(e.number))).toBe(false);
    // A manager who has left stops seeing their team, even in a workspace that leaves accounts on.
    await send('patch', '/hr/settings', { switchOffLeavers: false }, hr.cookie).expect(200);
    await send('patch', `/hr/employees/${numbers.boss}`, { status: 'left', lastWorkingDay: '2026-12-01' }, hr.cookie).expect(200);
    expect((await get(`/hr/employees/${numbers.worker}`, boss.cookie)).body).not.toHaveProperty('joinedOn');
    await send('patch', `/hr/employees/${numbers.boss}`, { status: 'active', lastWorkingDay: null }, hr.cookie).expect(200);
    await send('patch', '/hr/settings', { switchOffLeavers: true }, hr.cookie).expect(200);
  });

  it('sorts and filters the list on what the person asking can see', async () => {
    const all = async (query: string, cookie: string) => (await get(`/hr/employees?pageSize=100&${query}`, cookie).expect(200)).body;
    const names = (await all('sort=name&dir=desc', hr.cookie)).items.map((e: { name: string }) => e.name.toLowerCase());
    expect(names.length).toBeGreaterThan(2);
    expect(names).toEqual([...names].sort().reverse());
    const mine = await all(`filter=${encodeURIComponent(`number=${numbers.worker}`)}`, admin);
    expect(mine).toMatchObject({ total: 1, items: [{ number: numbers.worker }] });
    const [{ manager }] = mine.items;
    const under = await all(`filter=${encodeURIComponent(`manager=${manager.name}`)}`, admin);
    expect(under.total).toBe(under.items.length);
    expect(under.items.map((e: { number: string }) => e.number)).toContain(numbers.worker);
    // Employment details sort and filter only for those who see them.
    const joined = encodeURIComponent('joinedON2025-04-01');
    expect((await all(`filter=${joined}`, hr.cookie)).items.map((e: { number: string }) => e.number)).toContain(numbers.worker);
    expect((await all(`scope=team&filter=${joined}`, boss.cookie)).items.map((e: { number: string }) => e.number)).toContain(numbers.worker);
    for (const filter of [joined, 'status%3Dnotice', 'type%3Dintern']) await get(`/hr/employees?filter=${filter}`, admin).expect(400);
    const order = async (query: string) => (await all(query, admin)).items.map((e: { number: string }) => e.number);
    expect(await order('sort=joined&dir=desc')).toEqual(await order(''));
    await get('/hr/employees?filter=salary%3D1', hr.cookie).expect(400);
  });

  it('takes corrections from employees to HR and back', async () => {
    await send('post', '/hr/me/corrections', { message: 'Hello' }, agent.cookie).expect(400);
    const [sent] = (await send('post', '/hr/me/corrections', { message: 'My address is 9 New Road' }, worker.cookie).expect(201)).body;
    const [stored] = await db.select().from(employeeCorrections).where(eq(employeeCorrections.id, sent.id));
    expect(stored.message).not.toContain('New Road');
    expect((await get('/hr/corrections', hr.cookie).expect(200)).body).toMatchObject([{ id: sent.id, message: 'My address is 9 New Road', employee: { number: numbers.worker } }]);
    expect((await get('/hr/me', hr.cookie)).body.openCorrections).toBe(1);
    await send('patch', `/hr/corrections/${sent.id}`, { state: 'declined' }, hr.cookie).expect(400);
    await send('patch', `/hr/corrections/${sent.id}`, { state: 'done', reply: 'Changed, thanks' }, hr.cookie).expect(200);
    await send('patch', `/hr/corrections/${sent.id}`, { state: 'done' }, hr.cookie).expect(404);
    expect((await get('/hr/me/corrections', worker.cookie)).body).toMatchObject([{ state: 'done', reply: 'Changed, thanks' }]);
    expect((await get('/hr/me/corrections', colleague.cookie)).status).not.toBe(200); // signed out by the password reset
    expect((await get('/hr/me/corrections', lead.cookie)).body).toEqual([]);
  });

  it('refuses every HR route to those it isn’t for', async () => {
    const { stack } = (app.getHttpAdapter().getInstance() as { router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] } }).router;
    const routes = stack.flatMap(({ route }) => (route?.path.startsWith('/api/hr') ? Object.keys(route.methods).filter((m) => m !== '_all').map((m) => `${m.toUpperCase()} ${route.path}`) : []));
    expect(routes.filter((r) => ![...FOR_HR, ...FOR_ALL, ...OWN_ONLY].includes(r))).toEqual([]);
    expect(FOR_HR.filter((r) => !routes.includes(r))).toEqual([]);
    const answered: string[] = [];
    const people = { admin, boss: boss.cookie, lead: lead.cookie, worker: worker.cookie, agent: agent.cookie };
    for (const name of [...FOR_HR, ...OWN_ONLY]) {
      const [method, path] = name.split(' ');
      // The top of the reporting line, so nobody asking is above them; it isn't their own either.
      const ref = numbers.colleague;
      const url = path.replace(':ref', ref).replace(':id', randomUUID()).replace(':day', '2026-01-26').replace(':extraId', randomUUID()).replace(':kind', 'register');
      for (const [who, cookie] of Object.entries(people)) {
        const { status } = await http()[method.toLowerCase() as Method](url).set('Cookie', cookie).send({});
        if (status !== 403) answered.push(`${who}: ${name} → ${status}`);
      }
      const { status } = await http()[method.toLowerCase() as Method](url);
      if (status !== 401) answered.push(`signed out: ${name} → ${status}`);
    }
    expect(answered).toEqual([]);
  });

  it('keeps workspaces apart', async () => {
    const theirAdmin = (await get('/me', other)).body.id;
    const theirHr = await createUser(app, other);
    await send('patch', '/organisation', { hrEnabled: true, firstHrUserId: theirHr.id }, other).expect(200);
    expect((await get('/hr/employees?status=all', theirHr.cookie).expect(200)).body.total).toBe(0);
    await get(`/hr/employees/${numbers.worker}`, theirHr.cookie).expect(404);
    const id = (await get(`/hr/employees/${numbers.worker}`, hr.cookie)).body.id;
    for (const path of ['', '/private', '/log']) await get(`/hr/employees/${id}${path}`, theirHr.cookie).expect(404);
    await send('patch', `/hr/employees/${id}/private`, { pan: '' }, theirHr.cookie).expect(404);
    await send('post', '/hr/employees', { name: 'Theirs', manager: id }, theirHr.cookie).expect(400);
    await send('put', `/hr/people/${theirAdmin}`, {}, hr.cookie).expect(404);
    expect((await get('/hr/accounts', hr.cookie)).body.map((a: { id: string }) => a.id)).not.toContain(theirAdmin);
  });

  it('imports a whole company from one file, all or none', async () => {
    const file = (lines: string[]) => ['name,work_email,job_title,department,manager,joined_on,pan', ...lines].join('\n');
    const importing = async (csv: string, dryRun = false) => (await send('post', '/hr/employees/import', { csv, dryRun }, hr.cookie).expect(200)).body;
    const loop = await importing(file([`A ${run},a-${run}@x.example,,,b-${run}@x.example,,`, `B ${run},b-${run}@x.example,,,a-${run}@x.example,,`, `C ${run},c-${run}@x.example,,,nobody@x.example,,`]));
    expect(loop).toMatchObject({ ok: false, created: [] });
    expect(loop.problems.map((p: { line: number }) => p.line)).toEqual([2, 3, 4]);

    const good = file([`Dev One,${agent.email},Support,Help Desk,d2-${run}@x.example,2024-06-03,ABCDE1234F`, `Dev Two,d2-${run}@x.example,Lead,help desk,${numbers.boss},,`, `Boss again,boss@people.example,,,,,`]);
    const check = await importing(good, true);
    expect(check).toMatchObject({ ok: true, newDepartments: ['Help Desk'], skipped: [{ line: 4 }], created: [{ name: 'Dev One', manager: 'Dev Two', account: true }, { name: 'Dev Two', account: false }] });
    expect((await get('/hr/employees?q=Dev%20', hr.cookie)).body.total).toBe(0);
    await importing(good);
    const { items } = (await get('/hr/employees?q=Dev%20', hr.cookie)).body;
    expect(items).toMatchObject([{ name: 'Dev One', department: { name: 'Help Desk' }, manager: { name: 'Dev Two' } }, { name: 'Dev Two', manager: { number: numbers.boss } }]);
    // The agent's account came with it, so they see their own record now.
    expect((await get(`/hr/employees/${items[0].number}/private`, agent.cookie).expect(200)).body).toEqual({ pan: 'ABCDE1234F' });
    expect((await get('/hr/employees?scope=team', boss.cookie)).body.total).toBe(4);
    expect((await importing(good)).created).toEqual([]);
  });

  it('leaves employee records out of search, exports and clones', async () => {
    const found = await get(`/search?q=${encodeURIComponent(`Worker ${run}`)}`, admin);
    expect(JSON.stringify(found.body)).not.toContain(numbers.worker);
    for (const table of ['employees', 'departments', 'hr_log', 'employee_private']) expect((await get(`/export/${table}`, admin)).status).toBeGreaterThanOrEqual(400);
    const audit = await db.execute(sql`select count(*)::int as n from audit_log where entity_type like 'employee%' or changes::text like ${'%' + numbers.worker + '%'}`);
    expect(audit.rows[0].n).toBe(0);
  });

  it('passes the HR role on, and an admin who turns the module off and on gets nothing', async () => {
    const people = (await send('put', `/hr/people/${lead.id}`, {}, hr.cookie).expect(200)).body as { id: string }[];
    expect(people.map((p) => p.id).sort()).toEqual([hr.id, lead.id].sort());
    expect((await get(`/hr/employees/${numbers.boss}`, lead.cookie)).body).toHaveProperty('joinedOn');
    await send('delete', `/hr/people/${hr.id}`, undefined, lead.cookie).expect(200);
    await get('/hr/people', hr.cookie).expect(403);
    expect((await get('/hr/log', lead.cookie).expect(200)).body.map((e: { action: string }) => e.action)).toEqual(expect.arrayContaining(['hr_first', 'hr_given', 'hr_taken']));

    await send('patch', '/organisation', { hrEnabled: false }, admin).expect(200);
    for (const cookie of [admin, lead.cookie, worker.cookie]) await get('/hr/employees', cookie).expect(403);
    await send('patch', '/organisation', { hrEnabled: true, firstHrUserId: adminId }, admin).expect(409);
    // Even with nobody left in HR: there are records now.
    await db.update(users).set({ roles: ['requester'] }).where(eq(users.id, lead.id));
    await send('patch', '/organisation', { hrEnabled: true, firstHrUserId: adminId }, admin).expect(403);
    expect((await get('/me', admin)).body).toMatchObject({ hrEnabled: false });
    expect((await get('/me', admin)).body.roles).not.toContain('hr');
  });
});
