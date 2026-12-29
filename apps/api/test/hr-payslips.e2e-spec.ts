import { eq } from 'drizzle-orm';
import { employeePrivate, hrDocuments } from '../src/database/schema.js';
import { deliverEmails, mailbox } from './helpers.js';
import { hrWorkspace, type HrWorkspace } from './hr-helpers.js';

const pdf = (text: string) => Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n${text}\n%%EOF`);

describe('Payroll file and payslips (e2e)', () => {
  let w: HrWorkspace;
  const month = '2026-11';
  type Person = { number: string; daysEmployed: number; unpaidLeave: number; absent: number; daysToPay: number; joiner: boolean; leaver: boolean; changes: string[] };
  const people = async (of = month): Promise<Map<string, Person>> => new Map((await w.get(`/hr/payroll/inputs?month=${of}`, w.hr.cookie).expect(200)).body.people.map((p: Person) => [p.number, p]));
  const upload = (cookie: string, files: [string, Buffer][], of = month) => {
    const req = w.http().post('/api/hr/payslips').set('Cookie', cookie).field('month', of);
    for (const [name, file] of files) void req.attach('files', file, name);
    return req;
  };

  beforeAll(async () => {
    w = await hrWorkspace();
  });
  afterAll(() => w?.close());

  it('counts the days to pay: joiners, leavers, unpaid leave and absences', async () => {
    const { hr, worker, colleague, send } = w;
    const { body: joiner } = await send('post', '/hr/employees', { name: 'Midmonth Joiner', joinedOn: '2026-11-16' }, hr.cookie).expect(201);
    const { body: later } = await send('post', '/hr/employees', { name: 'Later Joiner', joinedOn: '2026-12-01' }, hr.cookie).expect(201);
    const { body: leaver } = await send('post', '/hr/employees', { name: 'Midmonth Leaver', joinedOn: '2020-01-01' }, hr.cookie).expect(201);
    await send('patch', `/hr/employees/${leaver.number}`, { lastWorkingDay: '2026-11-10' }, hr.cookie).expect(200);
    await send('post', '/hr/leave/types/starter', {}, hr.cookie).expect(201);
    const types = (await w.get('/hr/leave/types', hr.cookie)).body as { id: string; name: string; paid: boolean }[];
    const unpaid = types.find((t) => !t.paid)!;
    // Friday 27 November to Tuesday 1 December: two working days of it in November.
    expect((await people()).get(worker.number)).toMatchObject({ unpaidLeave: 0, daysToPay: 30 });
    await send('post', '/hr/leave', { typeId: unpaid.id, fromDay: '2026-11-27', toDay: '2026-12-01', employee: worker.number }, hr.cookie).expect(201);

    const all = await people();
    expect(all.get(worker.number)).toMatchObject({ daysEmployed: 30, unpaidLeave: 2, daysToPay: 28, joiner: false, leaver: false });
    expect(all.get(joiner.number)).toMatchObject({ daysEmployed: 15, daysToPay: 15, joiner: true });
    expect(all.get(leaver.number)).toMatchObject({ daysEmployed: 10, daysToPay: 10, leaver: true });
    expect(all.has(later.number)).toBe(false);

    await send('patch', '/hr/settings', { attendanceSince: '2026-11-30' }, hr.cookie).expect(200);
    expect((await people()).get(colleague.number)).toMatchObject({ absent: 1, daysToPay: 30 });
    await send('patch', '/hr/settings', { absencesUnpaid: true }, hr.cookie).expect(200);
    expect((await people()).get(colleague.number)).toMatchObject({ absent: 1, daysToPay: 29 });
    // Their leave that day is counted once.
    expect((await people()).get(worker.number)).toMatchObject({ absent: 0, daysToPay: 28 });
  });

  it('says what changed, never the value, and logs who takes private details', async () => {
    const { hr, worker, admin, lead, send, get } = w;
    const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()).slice(0, 7);
    await send('patch', `/hr/employees/${worker.number}`, { jobTitle: 'Senior tester' }, hr.cookie).expect(200);
    await send('patch', `/hr/employees/${worker.number}/private`, { bankAccount: '998877665544', pan: 'ABCDE1234F', esiNumber: '1234567890' }, hr.cookie).expect(200);
    expect((await people(now)).get(worker.number)!.changes.sort()).toEqual(['PAN', 'bank account', 'job title']);
    const file = (extra: string, cookie: string) => get(`/hr/payroll/inputs/file?month=${now}${extra}`, cookie);
    for (const cookie of [admin, lead.cookie, worker.cookie]) await file('&private=yes', cookie).expect(403);
    const plain = await file('', hr.cookie).expect(200);
    expect(plain.text).toContain(worker.number);
    expect(plain.text).not.toContain('998877665544');
    const opened = async () => (await get(`/hr/employees/${worker.number}/log`, hr.cookie)).body.filter((e: { action: string }) => e.action === 'private_opened').length;
    const before = await opened();
    const full = await file('&private=yes', hr.cookie).expect(200);
    expect(full.text).toContain('998877665544');
    expect(full.headers['cache-control']).toBe('no-store');
    expect(await opened()).toBe(before + 1);
    expect(await w.db.select().from(employeePrivate).where(eq(employeePrivate.employeeId, worker.employeeId))).toHaveLength(1);
  });

  it('gives each person their own payslip, all or none', async () => {
    const { hr, worker, colleague, lead, admin, app, db, get } = w;
    for (const cookie of [admin, lead.cookie]) await upload(cookie, [[`${worker.number}.pdf`, pdf('x')]]).expect(403);
    const bad = await upload(hr.cookie, [[`${worker.number}.pdf`, pdf('first')], ['EMP9999999.pdf', pdf('x')], ['payslip.pdf', pdf('x')], [`${colleague.number}.pdf`, Buffer.from('not one')]]).expect(400);
    expect(bad.body.message).toHaveLength(3);
    const docs = async (cookie: string, number: string) => (await get(`/hr/employees/${number}/documents`, cookie).expect(200)).body as { id: string; kind: string }[];
    expect(await docs(worker.cookie, worker.number)).toEqual([]);

    const { body } = await upload(hr.cookie, [[`Payslip ${worker.number} Nov.pdf`, pdf('worker pay')], [`${colleague.number}.pdf`, pdf('colleague pay')]]).expect(201);
    expect(body.filter((p: { documentId: string | null }) => p.documentId)).toHaveLength(2);
    const [mine] = await docs(worker.cookie, worker.number);
    expect(mine).toMatchObject({ kind: 'payslip', name: 'Payslip, November 2026' });
    expect((await get(`/hr/documents/${mine.id}/file`, worker.cookie).expect(200)).body.toString()).toContain('worker pay');
    for (const cookie of [colleague.cookie, lead.cookie, admin]) expect((await get(`/hr/documents/${mine.id}/file`, cookie)).status).toBeGreaterThanOrEqual(403);

    await deliverEmails(app);
    const mail = mailbox(app).filter({ to: worker.email }).find((m) => m.subject === 'Your payslip for November 2026');
    expect(mail?.html).toContain(worker.number);

    // Sent again, it takes the first one's place.
    await upload(hr.cookie, [[`${worker.number}.pdf`, pdf('corrected pay')]]).expect(201);
    const after = await docs(worker.cookie, worker.number);
    expect(after).toHaveLength(1);
    expect((await get(`/hr/documents/${after[0].id}/file`, worker.cookie)).body.toString()).toContain('corrected pay');
    expect(await db.select().from(hrDocuments).where(eq(hrDocuments.employeeId, worker.employeeId))).toHaveLength(1);
  });
});
