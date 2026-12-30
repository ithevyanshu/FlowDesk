import { eq } from 'drizzle-orm';
import { leaveRequests, users } from '../src/database/schema.js';
import { HrDaily } from '../src/hr/hr.jobs.js';
import { LeaveService } from '../src/hr/leave/leave.service.js';
import { withOrg } from '../src/tenancy/tenant.js';
import { deliverEmails, mailbox } from './helpers.js';
import { hrWorkspace, next, plus, today, type HrPerson, type HrWorkspace } from './hr-helpers.js';

describe('Leave (e2e)', () => {
  let w: HrWorkspace;
  const types: Record<string, string> = {};
  // Friday to the Wednesday after, with a holiday on the Tuesday: three working days.
  const [friday, tuesday, wednesday] = [next(5), plus(next(5), 4), plus(next(5), 5)];
  const balance = async (who: HrPerson, type = 'Earned leave') => (await w.get('/hr/leave/mine', who.cookie).expect(200)).body.balances.find((b: { name: string }) => b.name === type).balance;
  const ask = (who: HrPerson, body: object) => w.send('post', '/hr/leave', { typeId: types['Earned leave'], reason: 'Family wedding', ...body }, who.cookie);
  const sentTo = async (email: string) => {
    await deliverEmails(w.app);
    return mailbox(w.app).filter({ to: email });
  };

  beforeAll(async () => {
    w = await hrWorkspace();
  });
  afterAll(() => w?.close());

  it('starts from editable types, a leave year and holidays that HR sets', async () => {
    const { hr, admin, send, get } = w;
    // This month, so the days asked for below are all in the current year.
    await send('patch', '/hr/settings', { leaveYearStart: Number(today().slice(5, 7)) }, hr.cookie).expect(200);
    await send('patch', '/hr/settings', { leaveYearStart: 13 }, hr.cookie).expect(400);
    const list = (await send('post', '/hr/leave/types/starter', {}, hr.cookie).expect(201)).body;
    for (const t of list) types[t.name] = t.id;
    expect(Object.keys(types).sort()).toEqual(['Casual leave', 'Earned leave', 'Sick leave', 'Unpaid leave']);
    await send('post', '/hr/leave/types/starter', {}, hr.cookie).expect(409);
    await send('post', '/hr/leave/types', { name: 'earned leave' }, hr.cookie).expect(409);
    // Credits are kept by leave year, so it's fixed once there are some.
    await send('patch', '/hr/settings', { leaveYearStart: (Number(today().slice(5, 7)) % 12) + 1 }, hr.cookie).expect(409);
    const [calendar] = (await get('/hr/calendars', hr.cookie).expect(200)).body;
    await send('put', `/hr/calendars/${calendar.id}/holidays/${tuesday}`, { name: 'Festival' }, hr.cookie).expect(200);
    await send('put', `/hr/calendars/${calendar.id}/holidays/${tuesday}`, { name: 'Mine' }, admin).expect(403);
  });

  it('credits a balance once, however often it runs, and HR corrects it with a reason', async () => {
    const { hr, worker, send, get, app, orgId } = w;
    expect(await balance(worker, 'Sick leave')).toBe(12);
    expect(await balance(worker)).toBe(1.25);
    await app.get(HrDaily).run();
    expect(await withOrg(orgId, () => app.get(LeaveService).credit())).toBe(0);
    await send('post', `/hr/employees/${worker.number}/leave`, { typeId: types['Earned leave'], days: 8.75, reason: '' }, hr.cookie).expect(400);
    await send('post', `/hr/employees/${worker.number}/leave`, { typeId: types['Earned leave'], days: 8.75, reason: 'Carried from the old sheet' }, hr.cookie).expect(201);
    expect(await balance(worker)).toBe(10);
    await send('post', `/hr/employees/${hr.number}/leave`, { typeId: types['Earned leave'], days: 5, reason: 'For me' }, hr.cookie).expect(403);
    const { entries } = (await get(`/hr/employees/${worker.number}/leave`, worker.cookie).expect(200)).body;
    expect(entries.map((e: { kind: string }) => e.kind)).toContain('adjusted');
  });

  it('takes three days across a holiday, approved by email, and the balance drops by three', async () => {
    const { worker, lead, admin, http, get } = w;
    const span = { fromDay: friday, toDay: wednesday };
    expect((await w.send('post', '/hr/leave/preview', { typeId: types['Earned leave'], ...span }, worker.cookie).expect(200)).body).toMatchObject({ days: 3, left: 7, free: [{ name: 'Festival' }] });
    const request = (await ask(worker, span).expect(201)).body;
    expect(request).toMatchObject({ number: 'LVE0001001', days: 3, state: 'pending', reason: 'Family wedding' });
    await ask(worker, { fromDay: friday, toDay: friday }).expect(409);
    expect(await balance(worker)).toBe(10);

    const [mail] = await sentTo(lead.email);
    const text = JSON.stringify(mail);
    // Names and dates only: email is less private than FlowDesk.
    expect(text).toContain('LVE0001001');
    expect(text).not.toMatch(/Earned|wedding/);
    const [approve, decline] = [...new Set(text.match(/leave-approval\/[\w-]+/g))].map((l) => l.split('/')[1]);
    // Opening it decides nothing, and it's no use as another kind of link.
    expect((await http().get(`/api/leave-links/${approve}`).expect(200)).body).toMatchObject({ state: 'open', decision: 'approve', request: { days: 3, type: 'Earned leave' } });
    expect((await http().get(`/api/approval-links/${approve}`).expect(200)).body.state).toBe('invalid');
    expect((await http().get(`/api/leave-links/${approve.slice(0, -2)}AA`).expect(200)).body.state).toBe('invalid');
    expect(await balance(worker)).toBe(10);
    await http().post(`/api/leave-links/${decline}`).send({ note: '' }).expect(400);
    await http().post(`/api/leave-links/${approve}`).send({}).expect(200);
    expect(await balance(worker)).toBe(7);
    await http().post(`/api/leave-links/${decline}`).send({ note: 'Changed my mind' }).expect(409);
    expect(await balance(worker)).toBe(7);
    expect(JSON.stringify(await sentTo(worker.email))).toContain('approved');
    expect((await get('/hr/leave/mine', worker.cookie)).body.requests[0]).toMatchObject({ state: 'approved' });
    await get(`/hr/employees/${worker.number}/leave`, admin).expect(403);
  });

  it('shows the reason to the employee and HR only, and lets no one else decide', async () => {
    const { worker, lead, boss, colleague, hr, admin, get, send, db } = w;
    const day = plus(friday, 14);
    const { id } = (await ask(worker, { typeId: types['Sick leave'], fromDay: day, toDay: day, halfStart: true, reason: 'Surgery check-up' }).expect(201)).body;
    const [stored] = await db.select().from(leaveRequests).where(eq(leaveRequests.id, id));
    expect(stored.reason).not.toContain('Surgery');
    const seen = async (cookie: string) => (await get('/hr/leave', cookie).expect(200)).body as Record<string, unknown>[];
    expect(await seen(lead.cookie)).toMatchObject([{ id, days: 0.5, type: 'Sick leave', yours: true }]);
    expect(await seen(boss.cookie)).toMatchObject([{ id, yours: false }]);
    for (const cookie of [lead.cookie, boss.cookie]) expect(JSON.stringify(await seen(cookie))).not.toContain('Surgery');
    expect(JSON.stringify(await seen(hr.cookie))).toContain('Surgery');
    for (const cookie of [admin, colleague.cookie, worker.cookie]) {
      expect(await seen(cookie)).toEqual([]);
      await send('post', `/hr/leave/${id}/decide`, { decision: 'approve' }, cookie).expect(403);
    }
    for (const cookie of [admin, colleague.cookie, lead.cookie]) await send('post', `/hr/leave/${id}/cancel`, {}, cookie).expect(403);
    await send('post', '/hr/leave', { typeId: types['Sick leave'], fromDay: day, toDay: day, employee: worker.number }, lead.cookie).expect(403);
    // Half a day, not a whole one.
    const decided = (await send('post', `/hr/leave/${id}/decide`, { decision: 'approve' }, lead.cookie).expect(200)).body;
    expect(decided).not.toHaveProperty('reason');
    expect(await balance(worker, 'Sick leave')).toBe(11.5);
    await send('post', `/hr/leave/${id}/cancel`, {}, worker.cookie).expect(200);
    expect(await balance(worker, 'Sick leave')).toBe(12);
  });

  it('won’t spend days twice, whoever is quicker', async () => {
    const { worker } = w;
    const days = [21, 28].map((n) => plus(friday, n));
    // Seven left: five and five can't both go through.
    const both = await Promise.all(days.map((d) => ask(worker, { fromDay: plus(d, 3), toDay: plus(d, 7) })));
    expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
    const made = both.find((r) => r.status === 201)!.body;
    await ask(worker, { fromDay: plus(friday, 1), toDay: plus(friday, 2) }).expect(400);
    await w.send('post', `/hr/leave/${made.id}/decide`, { decision: 'decline', note: '' }, w.lead.cookie).expect(400);
    await w.send('post', `/hr/leave/${made.id}/decide`, { decision: 'decline', note: 'Release week' }, w.lead.cookie).expect(200);
    expect((await w.get('/hr/leave/mine', worker.cookie)).body.requests.find((r: { id: string }) => r.id === made.id)).toMatchObject({ state: 'declined', note: 'Release week' });
  });

  it('goes to the stand-in, or the next one up, while a manager is away', async () => {
    const { worker, lead, boss, colleague, hr, send, get, db } = w;
    await send('post', '/hr/leave', { typeId: types['Unpaid leave'], fromDay: today(), toDay: plus(today(), 6), employee: lead.number }, hr.cookie).expect(201);
    const day = plus(friday, 42);
    const { id } = (await ask(worker, { fromDay: day, toDay: day }).expect(201)).body;
    const yours = async (who: HrPerson) => (await get('/hr/leave', who.cookie)).body.find((r: { id: string }) => r.id === id)?.yours;
    expect(await yours(boss)).toBe(true);
    await send('put', '/hr/leave/stand-in', { employee: lead.number }, lead.cookie).expect(400);
    await send('put', '/hr/leave/stand-in', { employee: colleague.number }, lead.cookie).expect(200);
    expect(await yours(colleague)).toBe(true);
    expect(await yours(boss)).toBe(false);
    // Someone whose account is off decides nothing: it goes on up.
    await db.update(users).set({ active: false }).where(eq(users.id, colleague.id));
    expect(await yours(boss)).toBe(true);
    await db.update(users).set({ active: true }).where(eq(users.id, colleague.id));
    // A reminder, once.
    const leave = w.app.get(LeaveService);
    expect(await withOrg(w.orgId, () => leave.remind(plus(today(), 4)))).toBe(1);
    expect(await withOrg(w.orgId, () => leave.remind(plus(today(), 5)))).toBe(0);
    await send('post', `/hr/leave/${id}/decide`, { decision: 'approve' }, colleague.cookie).expect(200);
    await send('put', '/hr/leave/stand-in', { employee: null }, lead.cookie).expect(200);
  });

  it('shows the calendar to the team, and the report and opening balances to HR', async () => {
    const { worker, lead, boss, colleague, hr, admin, get, send } = w;
    const names = async (cookie: string) => (await get(`/hr/leave/calendar?from=${today()}&to=${plus(today(), 60)}`, cookie).expect(200)).body.leave.map((l: { employee: { number: string } }) => l.employee.number);
    expect(new Set(await names(boss.cookie))).toEqual(new Set([lead.number, worker.number]));
    expect(new Set(await names(worker.cookie))).toEqual(new Set([worker.number]));
    expect(await names(colleague.cookie)).toEqual([]);
    expect(await names(admin)).toEqual([]);
    const { rows } = (await get('/hr/leave/report', hr.cookie).expect(200)).body;
    expect(rows.find((r: { number: string; type: string }) => r.number === worker.number && r.type === 'Earned leave')).toMatchObject({ credited: 10, used: 4, balance: 6 });
    expect((await get('/hr/leave/report?format=csv', hr.cookie).expect(200)).text).toContain(worker.number);

    const csv = `employee,leave_type,days\n${colleague.number},Earned leave,4.5\n`;
    const load = async (text: string, dryRun = false) => (await send('post', '/hr/leave/opening', { csv: text, dryRun }, hr.cookie).expect(200)).body;
    expect(await load(`${csv}nobody@x.example,Earned leave,3\n`)).toMatchObject({ ok: false, added: 0, problems: [{ line: 3 }] });
    expect(await load(csv, true)).toMatchObject({ ok: true, added: 1 });
    expect(await balance(colleague)).toBe(1.25);
    await load(csv);
    expect(await balance(colleague)).toBe(5.75);
    expect(await load(csv)).toMatchObject({ ok: false });

    // Whoever brings the file in can't give themselves days, and each person's log says what they got.
    expect(await load(`employee,leave_type,days\n${hr.number},Earned leave,40\n`)).toMatchObject({ ok: false, added: 0, problems: [{ line: 2 }] });
    const log = (await get(`/hr/employees/${colleague.number}/log`, hr.cookie).expect(200)).body as { action: string; changes: object }[];
    expect(log.find((l) => l.action === 'leave_opening_imported')?.changes).toEqual({ 'Earned leave': { from: null, to: 4.5 } });
  });

  it('carries forward what a new year keeps and drops the rest, once', async () => {
    const { hr, worker, colleague, send, app, orgId } = w;
    await send('patch', `/hr/leave/types/${types['Earned leave']}`, { carryForwardDays: 5 }, hr.cookie).expect(200);
    const leave = app.get(LeaveService);
    const nextYear = `${Number(today().slice(0, 4)) + 1}-${today().slice(5, 7)}-01`;
    await withOrg(orgId, () => leave.credit(nextYear));
    await withOrg(orgId, () => leave.credit(nextYear));
    const { rows } = await withOrg(orgId, () => leave.report(Number(nextYear.slice(0, 4))));
    const of = (n: string, type: string) => rows.find((r) => r.number === n && r.type === type)?.balance;
    // Six left, one over what's kept; then the new year's first month.
    expect(of(worker.number, 'Earned leave')).toBe(6.25);
    expect(of(colleague.number, 'Earned leave')).toBe(6.25);
    expect(of(worker.number, 'Sick leave')).toBe(12);
  });
});
