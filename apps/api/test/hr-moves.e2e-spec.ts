import { eq, sql } from 'drizzle-orm';
import { StorageDisk } from '@nestjs/storage';
import { employees, hrDocuments, hrLog, leaveEntries, users } from '../src/database/schema.js';
import { HrDaily } from '../src/hr/hr.jobs.js';
import { LeaversService } from '../src/hr/people-moves/leavers.service.js';
import { withOrg } from '../src/tenancy/tenant.js';
import { createUser, deliverEmails, mailbox, type TestUser } from './helpers.js';
import { hrWorkspace, plus, today, type HrPerson, type HrWorkspace } from './hr-helpers.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\nthe words inside this contract\n%%EOF');

describe('Joining, leaving and documents (e2e)', () => {
  let w: HrWorkspace;
  let groupId: string;
  let agent: TestUser;
  let joiner: HrPerson;
  const templates: Record<string, string> = {};
  const sentTo = async (email: string) => {
    await deliverEmails(w.app);
    return mailbox(w.app).filter({ to: email });
  };
  const upload = (who: { cookie: string }, number: string, fields: Record<string, string>, file: Buffer = PDF, name = 'contract.pdf') => {
    const req = w.http().post(`/api/hr/employees/${number}/documents`).set('Cookie', who.cookie);
    for (const [k, v] of Object.entries(fields)) req.field(k, v);
    return req.attach('file', file, name);
  };

  beforeAll(async () => {
    w = await hrWorkspace();
    groupId = (await w.send('post', '/groups', { name: `IT ${w.run}` }, w.admin).expect(201)).body.id;
    agent = await createUser(w.app, w.admin, ['agent']);
    await w.send('put', `/groups/${groupId}/members/${agent.id}`, {}, w.admin);
    joiner = await w.employ(await createUser(w.app, w.admin), 'Joiner', { manager: w.lead.number, joinedOn: plus(today(), 5), jobTitle: 'Analyst' });
  });
  afterAll(() => w?.close());

  it('starts from checklists HR can change', async () => {
    const { hr, lead, send } = w;
    await send('post', '/hr/checklists/starter', { groupId }, lead.cookie).expect(403);
    for (const t of (await send('post', '/hr/checklists/starter', { groupId }, hr.cookie).expect(201)).body) templates[t.kind] = t.id;
    await send('post', '/hr/checklists/starter', { groupId }, hr.cookie).expect(409);
    await send('post', '/hr/checklists', { kind: 'joining', name: 'No group', steps: [{ title: 'Make an account', owner: 'it', days: 0 }] }, hr.cookie).expect(400);
  });

  it('gives a joiner a checklist: one request with IT’s subtasks, and tasks for the others', async () => {
    const { hr, lead, colleague, worker, send, get, admin } = w;
    await send('post', `/hr/employees/${joiner.number}/checklists`, { templateId: templates.joining }, lead.cookie).expect(403);
    const [list] = (await send('post', `/hr/employees/${joiner.number}/checklists`, { templateId: templates.joining }, hr.cookie).expect(201)).body;
    await send('post', `/hr/employees/${joiner.number}/checklists`, { templateId: templates.joining }, hr.cookie).expect(409);
    const forIt = list.tasks.filter((t: { owner: string }) => t.owner === 'it');
    expect(forIt).toHaveLength(2);
    const request = (await get(`/tickets/${list.request}`, admin).expect(200)).body;
    expect(request.description).toContain('Job: Analyst');
    for (const t of forIt) expect((await get(`/subtasks/${t.subtask}`, admin).expect(200)).body).toMatchObject({ group: { id: groupId } });

    // Each sees their own, a manager all of their team's, a colleague none.
    expect((await get(`/hr/employees/${joiner.number}/checklists`, joiner.cookie).expect(200)).body[0].tasks.every((t: { owner: string }) => t.owner === 'employee')).toBe(true);
    expect((await get(`/hr/employees/${joiner.number}/checklists`, lead.cookie).expect(200)).body[0].tasks).toHaveLength(7);
    await get(`/hr/employees/${joiner.number}/checklists`, colleague.cookie).expect(404);
    const mine = (await get('/hr/tasks', lead.cookie).expect(200)).body;
    expect(mine).toHaveLength(2);
    expect((await get('/hr/tasks', worker.cookie).expect(200)).body).toEqual([]);

    await send('patch', `/hr/tasks/${mine[0].id}`, { done: true }, worker.cookie).expect(403);
    await send('patch', `/hr/tasks/${mine[0].id}`, { done: true }, lead.cookie).expect(200);
    expect((await get('/hr/tasks', lead.cookie).expect(200)).body).toHaveLength(1);
    // IT finishes its own where it works, and that shows here.
    await send('patch', `/hr/tasks/${forIt[0].id}`, { done: true }, hr.cookie).expect(400);
    await w.db.execute(sql`update subtasks set status = 'complete' where number = ${forIt[0].subtask} and org_id = ${w.orgId}`);
    const after = (await get(`/hr/employees/${joiner.number}/checklists`, hr.cookie).expect(200)).body[0].tasks;
    expect(after.find((t: { id: string }) => t.id === forIt[0].id).done).toBe(true);
    expect((await sentTo(lead.email)).some((m) => m.subject?.includes('Things to do'))).toBe(true);
  });

  it('reminds once about a task that’s due', async () => {
    const due = plus(today(), 40);
    await w.app.get(HrDaily).run(due);
    await w.app.get(HrDaily).run(due);
    const to = (await sentTo(joiner.email)).filter((m) => m.subject?.startsWith('To do: Read My details'));
    expect(to).toHaveLength(1);
  });

  it('keeps documents encrypted, and shows them to HR and, when shared, the employee', async () => {
    const { hr, lead, worker, colleague, admin, http, send, get, db, app } = w;
    await upload(hr, worker.number, { kind: 'contract', name: 'Contract' }).expect(201);
    const [doc] = (await upload(hr, worker.number, { kind: 'identity', name: 'Passport', shared: 'true', expiresOn: plus(today(), 20) }).expect(201)).body;
    const { body: all } = await get(`/hr/employees/${worker.number}/documents`, hr.cookie).expect(200);
    const contract = all.find((d: { name: string }) => d.name === 'Contract');
    expect((await get(`/hr/employees/${worker.number}/documents`, worker.cookie).expect(200)).body.map((d: { name: string }) => d.name)).toEqual(['Passport']);
    await get(`/hr/documents/${contract.id}/file`, worker.cookie).expect(404);
    for (const who of [lead.cookie, colleague.cookie]) {
      await get(`/hr/employees/${worker.number}/documents`, who).expect(403);
      await get(`/hr/documents/${doc.id}/file`, who).expect(403);
      await upload({ cookie: who }, worker.number, { kind: 'other', name: 'Planted' }).expect(403);
    }
    expect((await get(`/hr/documents/${doc.id}/file`, admin)).status).toBeGreaterThanOrEqual(403);
    const file = await http().get(`/api/hr/documents/${doc.id}/file`).set('Cookie', worker.cookie).buffer(true).parse((res, done) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c)).on('end', () => done(null, Buffer.concat(parts)));
    }).expect(200);
    expect(Buffer.compare(file.body, PDF)).toBe(0);
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    const [row] = await db.select().from(hrDocuments).where(eq(hrDocuments.id, doc.id));
    expect((await app.get(StorageDisk).getBuffer(row.storageKey)).includes('the words inside')).toBe(false);

    // Employees add some kinds themselves, always shared; a page of HTML isn't a document.
    await upload(worker, worker.number, { kind: 'contract', name: 'My own contract' }).expect(400);
    expect((await upload(worker, worker.number, { kind: 'certificate', name: 'Degree', shared: 'false' }).expect(201)).body[0]).toMatchObject({ name: 'Degree', shared: true });
    await upload(worker, worker.number, { kind: 'other', name: 'Program' }, Buffer.from([0x4d, 0x5a, 0, 0, 1, 2, 3, 4]), 'a.pdf').expect(400);
    await send('delete', `/hr/documents/${doc.id}`, undefined, worker.cookie).expect(403);

    await app.get(HrDaily).run();
    await app.get(HrDaily).run();
    const warned = (await sentTo(hr.email)).filter((m) => m.subject?.includes('runs out'));
    expect(warned).toHaveLength(1);
    expect(warned[0].html).not.toContain('Passport');
  });

  it('shows what a leaver holds, moves their reports, and switches the account off after the last day', async () => {
    const { hr, boss, lead, worker, colleague, admin, db, send, get, app } = w;
    const [{ id: classId }] = (await get('/asset-classes', admin).expect(200)).body;
    await send('post', '/assets', { name: 'Laptop', classId, tag: `LT-${w.run}`, ownerId: lead.id }, admin).expect(201);
    await send('patch', `/hr/employees/${lead.number}`, { status: 'notice', lastWorkingDay: today() }, hr.cookie).expect(200);
    const holds = (await get(`/hr/employees/${lead.number}/handover`, boss.cookie).expect(200)).body;
    expect(holds.assets).toMatchObject([{ tag: `LT-${w.run}` }]);
    expect(holds.reports.map((r: { number: string }) => r.number).sort()).toEqual([worker.number, joiner.number].sort());
    await get(`/hr/employees/${lead.number}/handover`, lead.cookie).expect(403);
    await get(`/hr/employees/${lead.number}/handover`, colleague.cookie).expect(403);

    // One of the team takes over: they report to the leaver's manager, the rest to them.
    await send('post', `/hr/employees/${lead.number}/reports`, { manager: worker.number }, hr.cookie).expect(200);
    const managerOf = async (id: string) => (await db.select({ m: employees.managerId }).from(employees).where(eq(employees.id, id)))[0].m;
    expect(await managerOf(worker.employeeId)).toBe(boss.employeeId);
    expect(await managerOf(joiner.employeeId)).toBe(worker.employeeId);

    // Still working on the last day; gone the day after, with every session.
    await app.get(HrDaily).run();
    await get('/hr/me', lead.cookie).expect(200);
    await app.get(HrDaily).run(plus(today(), 1));
    await get('/hr/me', lead.cookie).expect(401);
    expect((await get(`/hr/employees/${lead.number}`, hr.cookie).expect(200)).body.status).toBe('left');
    expect((await db.select().from(users).where(eq(users.id, lead.id)))[0].active).toBe(false);
  });

  it('never switches off the last person in HR', async () => {
    const { hr, colleague, send, get, db } = w;
    await send('put', `/hr/people/${colleague.id}`, undefined, hr.cookie);
    // The colleague marks the other one as left, then is alone.
    await send('patch', `/hr/employees/${hr.number}`, { status: 'left', lastWorkingDay: today() }, colleague.cookie).expect(200);
    await get('/hr/me', hr.cookie).expect(401);
    await withOrg(w.orgId, () => w.app.get(LeaversService).accountOff({ id: null, name: 'FlowDesk' }, colleague.employeeId, colleague.id));
    await get('/hr/me', colleague.cookie).expect(200);
    const log = await db.select().from(hrLog).where(eq(hrLog.employeeId, colleague.employeeId));
    expect(log.some((l) => l.action === 'account_kept')).toBe(true);
  });

  it('deletes a record for good, only once they’ve left and by number', async () => {
    const { colleague, boss, worker, lead, db, send, get, app } = w;
    await send('patch', '/hr/settings', { retentionMonths: 12 }, colleague.cookie).expect(200);
    expect((await get('/hr/retention', colleague.cookie).expect(200)).body.people).toEqual([]);
    await send('delete', `/hr/employees/${worker.number}`, { number: worker.number }, colleague.cookie).expect(400);
    const [doc] = (await upload(colleague, lead.number, { kind: 'contract', name: 'Old contract' }).expect(201)).body;
    const [{ storageKey }] = await db.select().from(hrDocuments).where(eq(hrDocuments.id, doc.id));
    await db.update(employees).set({ joinedOn: '2019-01-01', lastWorkingDay: '2021-01-01' }).where(eq(employees.id, lead.employeeId));
    expect((await get('/hr/retention', colleague.cookie).expect(200)).body.people).toMatchObject([{ number: lead.number }]);
    await send('delete', `/hr/employees/${lead.number}`, { number: 'EMP0000000' }, colleague.cookie).expect(400);
    await send('delete', `/hr/employees/${lead.number}`, { number: lead.number }, boss.cookie).expect(403);
    await send('delete', `/hr/employees/${lead.number}`, { number: lead.number }, colleague.cookie).expect(204);
    await get(`/hr/employees/${lead.number}`, colleague.cookie).expect(404);
    for (const t of [hrDocuments, leaveEntries, hrLog] as const) expect(await db.select().from(t).where(eq(t.employeeId, lead.employeeId))).toEqual([]);
    await expect(app.get(StorageDisk).getBuffer(storageKey)).rejects.toThrow();
    const left = JSON.stringify(await db.select().from(hrLog).where(eq(hrLog.action, 'record_deleted')));
    expect(left).toContain(lead.number);
    expect(left).not.toContain('Lead');
  });
});
