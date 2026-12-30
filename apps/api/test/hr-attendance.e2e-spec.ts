import { eq } from 'drizzle-orm';
import { attendanceCorrections } from '../src/database/schema.js';
import { deliverEmails, mailbox } from './helpers.js';
import { hrWorkspace, plus, today, type HrWorkspace } from './hr-helpers.js';

describe('Attendance (e2e)', () => {
  let w: HrWorkspace;
  /** The last weekday before today. */
  let day = plus(today(), -1);
  while ([0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) day = plus(day, -1);
  const month = day.slice(0, 7);
  type Row = { day: string; state: string; late: boolean };
  const dayOf = (body: { days: Row[] }) => body.days.find((d) => d.day === day)!;

  beforeAll(async () => {
    w = await hrWorkspace();
  });
  afterAll(() => w?.close());

  it('is off until HR says from which day it’s kept', async () => {
    const { hr, worker, lead, get, send } = w;
    expect((await get('/hr/attendance/mine', worker.cookie).expect(200)).body).toEqual({ on: false });
    await send('post', '/hr/attendance/check', { action: 'in' }, worker.cookie).expect(400);
    await send('patch', '/hr/settings', { attendanceSince: day }, lead.cookie).expect(403);
    await send('patch', '/hr/settings', { attendanceSince: day, graceMinutes: 10 }, hr.cookie).expect(200);
    expect(dayOf((await get(`/hr/attendance/mine?month=${month}`, worker.cookie).expect(200)).body).state).toBe('absent');
  });

  it('checks someone in and out once a day', async () => {
    const { worker, admin, get, send } = w;
    const check = (action: string) => send('post', '/hr/attendance/check', { action }, worker.cookie);
    await check('out').expect(409);
    const sent = await Promise.all([check('in'), check('in')]);
    expect(sent.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await get('/hr/attendance/mine', worker.cookie)).body).toMatchObject({ next: 'out' });
    expect((await check('out').expect(200)).body).toMatchObject({ next: null });
    await check('in').expect(409);
    await send('post', '/hr/attendance/check', { action: 'in' }, admin).expect(400);
  });

  it('corrects a day once the manager agrees', async () => {
    const { worker, lead, colleague, db, app, get, send } = w;
    const asked = { day, checkIn: '09:05', checkOut: '18:10', reason: 'My badge was at home' };
    await send('post', '/hr/attendance/corrections', { ...asked, day: plus(today(), 1) }, worker.cookie).expect(400);
    await send('post', '/hr/attendance/corrections', { ...asked, checkIn: '25:00' }, worker.cookie).expect(400);
    const { body } = await send('post', '/hr/attendance/corrections', asked, worker.cookie).expect(201);
    const id = body.corrections[0].id;
    await deliverEmails(app);
    await send('post', '/hr/attendance/corrections', asked, worker.cookie).expect(409);
    const [kept] = await db.select().from(attendanceCorrections).where(eq(attendanceCorrections.id, id));
    expect(kept.reason).not.toContain('badge');

    expect((await get('/hr/attendance/corrections', colleague.cookie).expect(200)).body).toEqual([]);
    expect((await get('/hr/attendance/corrections', lead.cookie).expect(200)).body).toMatchObject([{ id, yours: true, reason: asked.reason }]);
    for (const who of [colleague, worker]) await send('post', `/hr/attendance/corrections/${id}/decide`, { decision: 'approve' }, who.cookie).expect(403);
    await send('post', `/hr/attendance/corrections/${id}/decide`, { decision: 'decline' }, lead.cookie).expect(400);
    const both = await Promise.all([1, 2].map(() => send('post', `/hr/attendance/corrections/${id}/decide`, { decision: 'approve' }, lead.cookie)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(dayOf((await get(`/hr/attendance/mine?month=${month}`, worker.cookie)).body)).toMatchObject({ state: 'present', late: false, source: 'correction' });

    await deliverEmails(app);
    const mail = mailbox(app).filter({ to: lead.email }).find((m) => m.subject?.includes('correct'));
    expect(mail?.html).not.toContain('badge');
    expect(mailbox(app).filter({ to: worker.email }).some((m) => m.subject?.includes('approved'))).toBe(true);
  });

  it('shows a month to the person, those above them and HR only', async () => {
    const { worker, lead, boss, colleague, hr, get } = w;
    const path = `/hr/employees/${worker.number}/attendance?month=${month}`;
    for (const who of [worker, lead, boss, hr]) await get(path, who.cookie).expect(200);
    await get(path, colleague.cookie).expect(403);
    const people = async (cookie: string) => (await get(`/hr/attendance/summary?month=${month}`, cookie).expect(200)).body.people.map((p: { number: string }) => p.number).sort();
    expect(await people(boss.cookie)).toEqual([lead.number, worker.number].sort());
    expect(await people(colleague.cookie)).toEqual([]);
    expect(await people(hr.cookie)).toHaveLength(5);
    const csv = await get(`/hr/attendance/summary?month=${month}&format=csv`, lead.cookie).expect(200);
    expect(csv.text).toContain(worker.number);
    expect(csv.text).not.toContain(colleague.number);
  });

  it('lets HR put a day right, never their own, and bring a file in, all or none', async () => {
    const { hr, lead, colleague, send, get } = w;
    await send('put', `/hr/employees/${hr.number}/attendance/${day}`, { checkIn: '09:00', checkOut: '18:00' }, hr.cookie).expect(403);
    const set = (body: object) => send('put', `/hr/employees/${lead.number}/attendance/${day}`, body, hr.cookie);
    expect(dayOf((await set({ checkIn: '09:11', checkOut: '12:00' }).expect(200)).body)).toMatchObject({ state: 'short', late: true });
    expect(dayOf((await set({ checkIn: null, checkOut: null }).expect(200)).body).state).toBe('absent');
    const importing = async (lines: string[], dryRun = false) => (await send('post', '/hr/attendance/import', { csv: ['employee,day,in,out', ...lines].join('\n'), dryRun }, hr.cookie).expect(200)).body;
    const bad = await importing([`${lead.number},${day},09:00,18:00`, `EMP9999999,${day},09:00,18:00`, `${colleague.number},2026-13-45,09:00,18:00`, `${colleague.number},${day},9am,18:00`]);
    expect(bad).toMatchObject({ ok: false, added: 0, problems: [{ line: 3 }, { line: 4 }, { line: 5 }] });
    const good = [`${lead.number},${day},9:00,18:00`, `${colleague.number},${day},09:30,`];
    expect(await importing([`${hr.number},${day},09:00,18:00`])).toMatchObject({ ok: false, added: 0, problems: [{ line: 2 }] });
    expect(await importing(good, true)).toMatchObject({ ok: true, added: 2 });
    expect(dayOf((await get(`/hr/employees/${lead.number}/attendance?month=${month}`, hr.cookie)).body).state).toBe('absent');
    await importing(good);
    await importing(good);
    expect(dayOf((await get(`/hr/employees/${lead.number}/attendance?month=${month}`, hr.cookie)).body)).toMatchObject({ state: 'present', source: 'import' });
    expect(dayOf((await get(`/hr/employees/${colleague.number}/attendance?month=${month}`, hr.cookie)).body)).toMatchObject({ state: 'missed_out', late: true });
    const log = (await get(`/hr/employees/${lead.number}/log`, hr.cookie).expect(200)).body as { action: string; changes: object }[];
    expect(log.find((l) => l.action === 'attendance_imported')?.changes).toMatchObject({ days: { from: null, to: 1 } });
    await send('patch', '/hr/settings', { selfCheckIn: false }, hr.cookie).expect(200);
    await send('post', '/hr/attendance/check', { action: 'in' }, lead.cookie).expect(400);
  });
});
