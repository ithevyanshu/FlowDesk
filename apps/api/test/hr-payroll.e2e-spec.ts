import { eq } from 'drizzle-orm';
import { hrLog, payExtras, paySlips, salaries } from '../src/database/schema.js';
import { deliverEmails, mailbox } from './helpers.js';
import { hrWorkspace, type HrPerson, type HrWorkspace } from './hr-helpers.js';

// Every rate here is made up for the test. None of them is the law's.
describe('Payroll (e2e)', () => {
  let w: HrWorkspace;
  let basic: string;
  let october: string;
  let november: string;
  type Slip = { id: string; number: string; gross: number; net: number; tax: number; warnings: string[] };
  const terms = (amount: number, more: object = {}) => ({ startsOn: '2026-10-01', amounts: { [basic]: amount }, pf: true, esi: false, professionalTax: '', taxRegime: 'Test regime', yearlyDeductions: 0, earlierIncome: 0, earlierTax: 0, monthlyTax: null, ...more });
  const slipOf = (run: { slips: Slip[] }, who: HrPerson) => run.slips.find((s) => s.number === who.number)!;

  beforeAll(async () => {
    w = await hrWorkspace();
    const { hr, send } = w;
    const part = { name: 'Basic pay', kind: 'earning', prorated: true, taxable: true, countsForPf: true, countsForEsi: true };
    basic = (await send('post', '/hr/payroll/components', part, hr.cookie).expect(201)).body[0].id;
    await send('post', '/hr/payroll/components', { ...part, name: 'BASIC PAY' }, hr.cookie).expect(409);
    const rate = (body: object) => send('post', '/hr/payroll/rates', body, hr.cookie);
    await rate({ startsOn: '2026-04-01', data: { kind: 'pf', employeePercent: 10, employerPercent: 10, pensionPercent: 6, wageCeiling: 20000, capped: true, rounding: 'nearest' } }).expect(201);
    await rate({ startsOn: '2026-11-01', data: { kind: 'pf', employeePercent: 20, employerPercent: 20, pensionPercent: 6, wageCeiling: 20000, capped: true, rounding: 'nearest' } }).expect(201);
    const tax = { kind: 'income_tax', standardDeduction: 0, slabs: [{ from: 0, percent: 10 }], rebateUpTo: null, marginalRelief: false, cessPercent: 0, surchargeOver: null };
    await rate({ startsOn: '2026-04-01', data: tax }).expect(400);
    await rate({ startsOn: '2026-04-01', name: 'Test regime', data: { ...tax, slabs: [{ from: 5, percent: 1 }, { from: 5, percent: 2 }] } }).expect(400);
    await rate({ startsOn: '2026-04-01', name: 'Test regime', data: tax }).expect(201);
    await rate({ startsOn: '2026-04-01', name: 'Test regime', data: tax }).expect(409);
  });
  afterAll(() => w?.close());

  it('lets HR set anyone’s pay but their own, and only them and HR see it', async () => {
    const { hr, boss, lead, worker, colleague, admin, send, get, db } = w;
    const set = (who: HrPerson, body: object, cookie = hr.cookie) => send('put', `/hr/employees/${who.number}/salary`, body, cookie);
    await set(hr, terms(1)).expect(403);
    for (const cookie of [boss.cookie, lead.cookie, worker.cookie, admin]) await set(worker, terms(99999), cookie).expect(403);
    await set(worker, { ...terms(30000), startsOn: '2026-10-05' }).expect(400);
    await set(worker, { ...terms(30000), amounts: { [crypto.randomUUID()]: 5 } }).expect(400);
    await set(worker, terms(30000)).expect(200);
    await set(colleague, terms(50000, { pf: false })).expect(200);
    expect((await get(`/hr/employees/${worker.number}/salary`, worker.cookie).expect(200)).body.history).toMatchObject([{ startsOn: '2026-10-01', amounts: { [basic]: 30000 } }]);
    for (const cookie of [boss.cookie, lead.cookie, colleague.cookie, admin]) await get(`/hr/employees/${worker.number}/salary`, cookie).expect(403);

    // They see that HR opened it.
    await get(`/hr/employees/${worker.number}/salary`, hr.cookie).expect(200);
    const theirs = (await get(`/hr/employees/${worker.number}/log`, worker.cookie).expect(200)).body as { action: string }[];
    expect(theirs.map((l) => l.action)).toEqual(expect.arrayContaining(['pay_changed', 'pay_opened']));
    const [kept] = await db.select().from(salaries).where(eq(salaries.employeeId, worker.employeeId));
    expect(kept.data).not.toContain('30000');
    const log = await db.select().from(hrLog).where(eq(hrLog.employeeId, worker.employeeId));
    expect(log.some((l) => l.action === 'pay_changed')).toBe(true);
    expect(JSON.stringify(log)).not.toContain('30000');
  });

  it('works out a month with the rates that were in force', async () => {
    const { hr, worker, colleague, lead, send, get } = w;
    const { body: run } = await send('post', '/hr/payroll/runs', { month: '2026-10' }, hr.cookie).expect(201);
    october = run.id;
    const listed = (await get('/hr/payroll/runs', hr.cookie).expect(200)).body.find((r: { id: string }) => r.id === october);
    expect(listed.people).toBe((await get(`/hr/payroll/runs/${october}`, hr.cookie).expect(200)).body.slips.length);
    expect(listed.people).toBeGreaterThan(0);
    await send('post', '/hr/payroll/runs', { month: '2026-10' }, hr.cookie).expect(409);
    // Six months left: the year comes to 180,000, taxed at 10%.
    expect(slipOf(run, worker)).toMatchObject({ gross: 30000, tax: 3000, net: 25000 });
    expect(slipOf(run, colleague)).toMatchObject({ gross: 50000, tax: 5000, net: 45000 });
    expect(run.withoutPay.map((p: { number: string }) => p.number)).toContain(lead.number);
    expect(run.totals).toMatchObject({ gross: 80000, net: 70000, employer: 2000 });

    const extra = (body: object, id = october) => send('post', `/hr/payroll/runs/${id}/extras`, body, hr.cookie);
    await extra({ employee: hr.number, name: 'Bonus', kind: 'earning', amount: 5 }).expect(403);
    const { body: with_ } = await extra({ employee: worker.number, name: 'Refund for travel', kind: 'earning', amount: 1000, taxable: false }).expect(201);
    expect(slipOf(with_, worker)).toMatchObject({ gross: 31000, tax: 3000, net: 26000 });
    const [kept] = await w.db.select().from(payExtras).where(eq(payExtras.runId, october));
    expect(kept.data).not.toContain('travel');

    // A draft is HR's alone.
    expect((await get('/hr/payslips/mine', worker.cookie).expect(200)).body).toEqual([]);
    await get(`/hr/payslips/${slipOf(with_, worker).id}`, worker.cookie).expect(404);
  });

  it('won’t finish figures HR hasn’t seen, then locks them and tells people', async () => {
    const { hr, worker, colleague, lead, boss, admin, send, get, app, db } = w;
    const finish = (id: string) => send('post', `/hr/payroll/runs/${id}/finish`, {}, hr.cookie);
    await send('put', `/hr/employees/${colleague.number}/salary`, terms(60000, { pf: false }), hr.cookie).expect(200);
    expect((await finish(october).expect(409)).body.message).toContain('worked out again');
    const { body: run } = await finish(october).expect(200);
    expect(slipOf(run, colleague)).toMatchObject({ gross: 60000 });
    await finish(october).expect(409);
    await send('post', `/hr/payroll/runs/${october}/calculate`, {}, hr.cookie).expect(409);
    await send('delete', `/hr/payroll/runs/${october}`, undefined, hr.cookie).expect(409);
    await send('put', `/hr/employees/${worker.number}/salary`, terms(1), hr.cookie).expect(409);
    await send('post', '/hr/payroll/runs', { month: '2026-09' }, hr.cookie).expect(409);

    const [mine] = (await get('/hr/payslips/mine', worker.cookie).expect(200)).body;
    expect(mine).toMatchObject({ month: '2026-10', net: 26000 });
    const slip = await get(`/hr/payslips/${mine.id}`, worker.cookie).expect(200);
    expect(slip.body).toMatchObject({ net: 26000, warnings: [] });
    expect(slip.headers['cache-control']).toBe('no-store');
    for (const cookie of [colleague.cookie, lead.cookie, boss.cookie, admin]) expect((await get(`/hr/payslips/${mine.id}`, cookie)).status).toBeGreaterThanOrEqual(403);
    const [kept] = await db.select().from(paySlips).where(eq(paySlips.id, mine.id));
    expect(kept.data).not.toContain('26000');

    await deliverEmails(app);
    const mail = mailbox(app).filter({ to: worker.email }).find((m) => m.subject === 'Your payslip for October 2026');
    expect(mail?.html).toBeTruthy();
    expect(mail!.html).not.toMatch(/26,?000/);
  });

  it('carries the year’s tax on, uses the new rate, and finishes months in order', async () => {
    const { hr, worker, send } = w;
    const { body: nov } = await send('post', '/hr/payroll/runs', { month: '2026-11' }, hr.cookie).expect(201);
    november = nov.id;
    // PF went from 10% to 20% on 1 November; the tax is still 3,000 a month.
    expect(slipOf(nov, worker)).toMatchObject({ gross: 30000, tax: 3000, net: 23000 });
    const { body: dec } = await send('post', '/hr/payroll/runs', { month: '2026-12' }, hr.cookie).expect(201);
    expect((await send('post', `/hr/payroll/runs/${dec.id}/finish`, {}, hr.cookie).expect(409)).body.message).toContain('2026-11');
    await send('delete', `/hr/payroll/runs/${dec.id}`, undefined, hr.cookie).expect(204);
    const { body: over } = await send('post', `/hr/payroll/runs/${november}/extras`, { employee: worker.number, name: 'Advance', kind: 'deduction', amount: 90000 }, hr.cookie).expect(201);
    expect(slipOf(over, worker).net).toBeLessThan(0);
    await send('post', `/hr/payroll/runs/${november}/finish`, {}, hr.cookie).expect(400);
    const { body: again } = await send('delete', `/hr/payroll/runs/${november}/extras/${over.extras[0].id}`, undefined, hr.cookie).expect(200);
    expect(slipOf(again, worker).net).toBe(23000);
  });

  it('gives the figures for each return, and logs whose private details went out', async () => {
    const { hr, worker, colleague, admin, lead, send, get } = w;
    await send('patch', `/hr/employees/${worker.number}/private`, { bankAccount: '112233445566', uan: '100200300400', pan: 'ABCDE1234F' }, hr.cookie).expect(200);
    const report = (kind: string, cookie = hr.cookie) => get(`/hr/payroll/runs/${october}/reports/${kind}`, cookie);
    for (const cookie of [admin, lead.cookie, worker.cookie]) await report('bank', cookie).expect(403);
    await report('everything').expect(400);
    const register = (await report('register').expect(200)).text;
    expect(register).toContain('Basic pay');
    expect(register).not.toContain('112233445566');
    const pf = (await report('pf').expect(200)).text;
    expect(pf).toContain('100200300400');
    expect(pf).toContain('2000');
    expect(pf).not.toContain(colleague.number);
    expect((await report('bank').expect(200)).text).toContain('112233445566');
    expect((await report('income-tax').expect(200)).text).toContain('ABCDE1234F');
    const log = (await get(`/hr/employees/${worker.number}/log`, worker.cookie).expect(200)).body as { action: string }[];
    expect(log.filter((l) => l.action === 'private_opened').length).toBeGreaterThanOrEqual(3);
  });
});
