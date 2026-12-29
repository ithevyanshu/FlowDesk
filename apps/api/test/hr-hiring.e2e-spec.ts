import { eq } from 'drizzle-orm';
import { candidateNotes, candidates, hrLog, interviewers, interviews } from '../src/database/schema.js';
import { HrDaily } from '../src/hr/hr.jobs.js';
import { deliverEmails, mailbox } from './helpers.js';
import { hrWorkspace, plus, today, type HrWorkspace } from './hr-helpers.js';

const CV = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\nwhat this person has done\n%%EOF');

describe('Hiring (e2e)', () => {
  let w: HrWorkspace;
  let opening: string;
  let ann: string;
  const add = (cookie: string, fields: Record<string, string>, file?: Buffer, id = opening) => {
    const req = w.http().post(`/api/hr/openings/${id}/candidates`).set('Cookie', cookie);
    for (const [k, v] of Object.entries(fields)) void req.field(k, v);
    return file ? req.attach('file', file, 'cv.pdf') : req;
  };
  const candidate = (id: string, cookie: string) => w.get(`/hr/candidates/${id}`, cookie);

  beforeAll(async () => {
    w = await hrWorkspace();
  });
  afterAll(() => w?.close());

  it('shows an opening to HR and its hiring manager only', async () => {
    const { hr, lead, boss, worker, admin, send, get } = w;
    const body = { title: 'Network engineer', hiringManager: lead.number, positions: 1, location: 'Pune' };
    for (const cookie of [lead.cookie, admin]) await send('post', '/hr/openings', body, cookie).expect(403);
    const { body: made } = await send('post', '/hr/openings', body, hr.cookie).expect(201);
    expect(made).toMatchObject({ number: 'JOB0001001', state: 'open', hiringManager: { number: lead.number } });
    opening = made.id;
    expect((await get('/hr/openings', lead.cookie).expect(200)).body).toHaveLength(1);
    for (const cookie of [boss.cookie, worker.cookie, admin]) {
      expect((await get('/hr/openings', cookie).expect(200)).body).toEqual([]);
      await get(`/hr/openings/${opening}`, cookie).expect(404);
      await add(cookie, { name: 'Sneaky Person' }).expect(404);
    }
  });

  it('keeps a candidate’s details and CV from everyone else, and from the database', async () => {
    const { hr, lead, boss, worker, admin, db, get, app } = w;
    await add(hr.cookie, { name: 'A' }).expect(400);
    await add(hr.cookie, { name: 'Fake File' }, Buffer.from([0, 1, 2, 3])).expect(400);
    const { body } = await add(hr.cookie, { name: 'Ann Applicant', email: 'ann@example.com', phone: '555 0100', source: 'A friend' }, CV).expect(201);
    ann = body.id;
    expect((await candidate(ann, lead.cookie).expect(200)).body).toMatchObject({ part: 'manager', contact: { email: 'ann@example.com' }, cv: 'cv.pdf' });
    expect(Buffer.compare((await get(`/hr/candidates/${ann}/cv`, lead.cookie).expect(200)).body, CV)).toBe(0);
    for (const cookie of [boss.cookie, worker.cookie, admin]) {
      await candidate(ann, cookie).expect(404);
      await get(`/hr/candidates/${ann}/cv`, cookie).expect(404);
    }
    const [kept] = await db.select().from(candidates).where(eq(candidates.id, ann));
    expect(kept.contact).not.toContain('ann@');
    await deliverEmails(app);
    expect(mailbox(app).filter({ to: lead.email }).some((m) => m.subject === 'A candidate for Network engineer: Ann Applicant')).toBe(true);
  });

  it('gives an interviewer the CV and their own say, nothing more', async () => {
    const { hr, lead, worker, colleague, send, get, db, app } = w;
    await send('post', `/hr/candidates/${ann}/notes`, { text: 'Asked for a lot' }, lead.cookie).expect(201);
    const plan = (body: object, cookie = lead.cookie) => send('post', `/hr/candidates/${ann}/interviews`, body, cookie);
    const when = `${plus(today(), 3)}T05:30:00Z`;
    await plan({ startsAt: when, interviewers: [] }).expect(400);
    const { body } = await plan({ startsAt: when, place: 'Room 2', interviewers: [worker.number, colleague.number] }).expect(201);
    expect(body).toMatchObject({ stage: 'interview' });
    const interview = body.interviews[0].id;

    const seen = (await candidate(ann, worker.cookie).expect(200)).body;
    expect(seen).toMatchObject({ part: 'interviewer', name: 'Ann Applicant', notes: [] });
    expect(seen.contact).toBeUndefined();
    expect(seen.offer).toBeUndefined();
    expect(seen.interviews[0].interviewers).toHaveLength(1);
    await get(`/hr/candidates/${ann}/cv`, worker.cookie).expect(200);
    await get(`/hr/openings/${opening}`, worker.cookie).expect(404);
    for (const [path, more] of [['stage', { stage: 'rejected' }], ['notes', { text: 'x' }], ['interviews', { startsAt: when, interviewers: [worker.number] }]] as const) await send('post', `/hr/candidates/${ann}/${path}`, more, worker.cookie).expect(403);

    const say = (cookie: string, verdict = 'yes') => send('post', `/hr/interviews/${interview}/feedback`, { verdict, note: 'Knows routing well' }, cookie);
    await say(worker.cookie).expect(409);
    await db.update(interviews).set({ startsAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(interviews.id, interview));
    await say(hr.cookie).expect(404);
    await say(worker.cookie).expect(201);
    await say(worker.cookie, 'no').expect(409);
    expect((await get('/hr/interviews/mine', colleague.cookie).expect(200)).body).toMatchObject([{ id: interview, candidate: { id: ann } }]);
    const theirs = (await candidate(ann, colleague.cookie).expect(200)).body;
    expect(JSON.stringify(theirs)).not.toContain('routing');
    expect((await candidate(ann, lead.cookie)).body.interviews[0].interviewers).toEqual(expect.arrayContaining([expect.objectContaining({ number: worker.number, verdict: 'yes', note: 'Knows routing well' })]));
    const rows = await db.select().from(interviewers).where(eq(interviewers.interviewId, interview));
    expect(JSON.stringify(rows)).not.toContain('routing');

    await app.get(HrDaily).run(today());
    await app.get(HrDaily).run(today());
    await deliverEmails(app);
    const asked = (to: string) => mailbox(app).filter({ to }).filter((m) => m.subject === 'What did you think of Ann Applicant?').length;
    expect([asked(colleague.email), asked(worker.email)]).toEqual([1, 0]);

    const { body: second } = await plan({ startsAt: when, interviewers: [colleague.number] }).expect(201);
    const cancelled = second.interviews.find((i: { id: string }) => i.id !== interview).id;
    await send('post', `/hr/interviews/${cancelled}/cancel`, {}, worker.cookie).expect(403);
    await send('post', `/hr/interviews/${cancelled}/cancel`, {}, lead.cookie).expect(200);
    await send('post', `/hr/interviews/${cancelled}/cancel`, {}, lead.cookie).expect(409);
  });

  it('keeps the offer to HR, and makes whoever accepts an employee, once', async () => {
    const { hr, lead, worker, admin, send, get, db } = w;
    const offer = { pay: '12 lakh a year', startOn: plus(today(), 30), terms: 'Three months’ notice' };
    const hire = () => send('post', `/hr/candidates/${ann}/hire`, { joinedOn: plus(today(), 30) }, hr.cookie);
    for (const cookie of [lead.cookie, worker.cookie, admin]) await send('put', `/hr/candidates/${ann}/offer`, offer, cookie).expect(403);
    await hire().expect(409);
    expect((await send('put', `/hr/candidates/${ann}/offer`, offer, hr.cookie).expect(200)).body).toMatchObject({ stage: 'offer', offer });
    const managers = (await candidate(ann, lead.cookie).expect(200)).body;
    expect(managers.offerState).toBe('made');
    expect(JSON.stringify(managers)).not.toContain('lakh');
    await send('post', `/hr/candidates/${ann}/stage`, { stage: 'rejected' }, lead.cookie).expect(403);
    await hire().expect(409);
    await send('post', `/hr/candidates/${ann}/offer/answer`, { accepted: true }, hr.cookie).expect(200);
    const both = await Promise.all([hire(), hire()]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    const { number } = both.find((r) => r.status === 201)!.body;
    const { body: person } = await get(`/hr/employees/${number}`, hr.cookie).expect(200);
    expect(person).toMatchObject({ name: 'Ann Applicant', jobTitle: 'Network engineer', location: 'Pune', manager: { number: lead.number } });
    const [cv] = (await get(`/hr/employees/${number}/documents`, hr.cookie).expect(200)).body;
    expect(cv).toMatchObject({ name: 'CV', shared: false });
    expect(Buffer.compare((await get(`/hr/documents/${cv.id}/file`, hr.cookie).expect(200)).body, CV)).toBe(0);
    await send('post', `/hr/candidates/${ann}/stage`, { stage: 'rejected' }, hr.cookie).expect(409);
    await candidate(ann, worker.cookie).expect(404);
    expect((await get('/hr/interviews/mine', worker.cookie).expect(200)).body).toEqual([]);
    expect(JSON.stringify(await db.select().from(candidateNotes).where(eq(candidateNotes.candidateId, ann)))).not.toContain('Asked for a lot');
  });

  it('deletes candidates when HR says, or once kept long enough, leaving no name behind', async () => {
    const { hr, lead, send, db, app, orgId } = w;
    const make = async (name: string) => (await add(lead.cookie, { name }, CV).expect(201)).body.id as string;
    const [asks, old, recent] = [await make('Wants Out'), await make('Longago Applicant'), await make('Recent Applicant')];
    await send('patch', `/hr/openings/${opening}`, { state: 'closed' }, hr.cookie).expect(409);
    await send('delete', `/hr/candidates/${asks}`, undefined, lead.cookie).expect(403);
    await send('delete', `/hr/candidates/${asks}`, undefined, hr.cookie).expect(204);
    for (const id of [old, recent]) await send('post', `/hr/candidates/${id}/stage`, { stage: 'rejected', note: 'Not this time' }, lead.cookie).expect(200);
    await db.update(candidates).set({ decidedAt: new Date(Date.now() - 200 * 86_400_000) }).where(eq(candidates.id, old));
    await app.get(HrDaily).run(today());
    expect(await db.select().from(candidates).where(eq(candidates.id, old))).toHaveLength(1);
    await send('patch', '/hr/settings', { candidateMonths: 6 }, hr.cookie).expect(200);
    await app.get(HrDaily).run(today());
    const left = await db.select({ id: candidates.id }).from(candidates).where(eq(candidates.openingId, opening));
    expect(left.map((c) => c.id).sort()).toEqual([ann, recent].sort());
    const log = JSON.stringify(await db.select().from(hrLog).where(eq(hrLog.orgId, orgId)));
    expect(log).not.toMatch(/Wants Out|Longago/);
    await send('patch', `/hr/openings/${opening}`, { state: 'closed' }, hr.cookie).expect(200);
    await add(lead.cookie, { name: 'Too Late' }).expect(409);
  });
});
