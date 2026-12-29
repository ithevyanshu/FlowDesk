import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ActivitiesService } from '../src/crm/activities.service.js';
import { dayIn, daysBefore, quarterOf } from '../src/crm/days.js';
import type { Db } from '../src/database/db.js';
import { deals } from '../src/database/schema.js';
import { createApp, createUser, deliverEmails, mailbox, signIn, type TestUser } from './helpers.js';

const cookieOf = (res: request.Response) =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-sid='))!
    .split(';')[0];
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

const today = dayIn(new Date());
/** 10:00 today in Kolkata, when reminders go out. */
const morning = new Date(`${today}T10:00:00+05:30`);

// Workspaces of its own, with the CRM on.
describe('Activities and sales figures (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let other: string;
  let sales: TestUser;
  let colleague: TestUser;
  let manager: TestUser;
  let agent: TestUser;
  let requester: TestUser;
  let acme: { id: string; number: string };
  let ravi: { id: string };
  let stages: { id: string; name: string }[];
  const run = randomUUID().slice(0, 8);
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'delete', path: string, body: object = {}, cookie = sales.cookie) => http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const post = (path: string, body: object = {}, cookie = sales.cookie) => send('post', path, body, cookie);
  const get = (path: string, cookie = sales.cookie) => http().get(`/api${path}`).set('Cookie', cookie);
  const workspace = async (who: string) => {
    const cookie = cookieOf(
      await http()
        .post('/api/signup')
        .send({ organisation: { name: `${who} ${run}`, kind: 'company' }, admin: { name: `${who} Admin`, email: `${who.toLowerCase()}-${run}@example.com`, password: 'follow-password-123' }, timeZone: 'Asia/Kolkata' })
        .expect(201),
    );
    await send('patch', '/organisation', { crmEnabled: true }, cookie).expect(200);
    return cookie;
  };
  const deal = async (title: string, body: object = {}, cookie = sales.cookie) => (await post('/deals', { title: `${title} ${run}`, company: acme.number, ...body }, cookie).expect(201)).body;
  const activity = async (body: object, cookie = sales.cookie) => (await post('/activities', { kind: 'call', title: 'Ring them', ...body }, cookie).expect(201)).body;
  const titles = async (query: string, cookie = sales.cookie) => (await get(`/activities?${query}`, cookie).expect(200)).body.items.map((a: { title: string }) => a.title);
  const stage = (name: string) => stages.find((s) => s.name === name)!.id;
  const inbox = (user: TestUser) => mailbox(app).filter({ to: user.email });

  beforeAll(async () => {
    app = await createApp();
    [admin, other] = [await workspace('Follow'), await workspace('Stranger')];
    [sales, colleague, manager, agent, requester] = await Promise.all(([['sales'], ['sales'], ['manager'], ['agent'], ['requester']] as const).map((r) => createUser(app, admin, [...r])));
    acme = (await post('/companies', { name: `Acme ${run}` }).expect(201)).body;
    ravi = (await post('/contacts', { name: `Ravi ${run}`, company: acme.number }).expect(201)).body;
    stages = (await get('/deal-stages').expect(200)).body.stages;
  });
  afterAll(() => app?.close());

  it('keeps a timeline on a deal, its company and its contact', async () => {
    const d = await deal('Timeline');
    const planned = await activity({ deal: d.number, contactId: ravi.id, title: 'Send the offer', dueDate: daysBefore(today, -3) });
    expect(planned).toMatchObject({ deal: { number: d.number }, company: { id: acme.id }, contact: { id: ravi.id }, owner: { id: sales.id }, author: { id: sales.id }, doneOn: null, canEdit: true });
    await activity({ deal: d.number, title: 'First call', doneOn: daysBefore(today, 5) });
    await activity({ company: acme.number, kind: 'meeting', title: 'Office visit', doneOn: daysBefore(today, 2) });
    // Still to do first, then what was done, latest first.
    expect(await titles(`deal=${d.number}`)).toEqual(['Send the offer', 'First call']);
    expect(await titles(`company=${acme.number}`)).toEqual(['Send the offer', 'Office visit', 'First call']);
    expect(await titles(`contact=${ravi.id}`)).toEqual(['Send the offer']);
    await send('patch', `/activities/${planned.id}`, { doneOn: today, notes: 'Sent' }).expect(200);
    expect(await titles(`deal=${d.number}&state=done`)).toEqual(['Send the offer', 'First call']);
    expect((await get(`/activities?deal=${d.number}&state=open`)).body.total).toBe(0);
    await send('delete', `/activities/${planned.id}`).expect(204);
    expect(await titles(`deal=${d.number}`)).toEqual(['First call']);
  });

  it('hides what is on a deal from whoever the deal is hidden from', async () => {
    const d = await deal('Hidden');
    const secret = await activity({ deal: d.number, title: `Hidden ${run}` });
    const shared = await activity({ company: acme.number, title: `Shared ${run}` });
    for (const who of [colleague, agent]) {
      const seen = await titles(`company=${acme.number}&pageSize=100`, who.cookie);
      expect(seen).toContain(shared.title);
      expect(seen).not.toContain(secret.title);
      await send('patch', `/activities/${secret.id}`, { title: 'Mine' }, who.cookie).expect(404);
      await send('delete', `/activities/${secret.id}`, {}, who.cookie).expect(404);
      // One they see isn't theirs to change either.
      await send('patch', `/activities/${shared.id}`, { title: 'Mine' }, who.cookie).expect(403);
      await post('/activities', { kind: 'note', title: 'Sneaky', deal: d.number }, who.cookie).expect(who === agent ? 403 : 404);
    }
    expect(await titles(`deal=${d.number}`, manager.cookie)).toEqual([secret.title]);
    await get('/activities', requester.cookie).expect(403);
    await send('patch', `/activities/${secret.id}`, { title: 'Theirs' }, other).expect(404);
    expect((await get('/activities', other).expect(200)).body.total).toBe(0);

    // Only someone who sees the deal can be given it.
    expect((await get(`/activities/owners?deal=${d.number}`)).body.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([sales.id, manager.id]));
    expect((await get(`/activities/owners?deal=${d.number}`)).body.map((p: { id: string }) => p.id)).not.toContain(colleague.id);
    await post('/activities', { kind: 'task', title: 'For them', deal: d.number, ownerId: colleague.id }).expect(400);
  });

  it('refuses what makes no sense', async () => {
    const d = await deal('Checks');
    const elsewhere = (await post('/contacts', { name: 'Elsewhere', company: (await post('/companies', { name: `Else ${run}` })).body.number })).body;
    for (const body of [{}, { deal: d.number, company: acme.number }, { company: acme.number, doneOn: daysBefore(today, -5) }, { company: acme.number, contactId: elsewhere.id }, { deal: d.number, contactId: elsewhere.id }, { company: acme.number, kind: 'fax' }])
      await post('/activities', { kind: 'call', title: 'Odd', ...body }).expect(400);
  });

  it('hands what is still to do to a deal’s new owner', async () => {
    const d = await deal('Handover');
    const todo = await activity({ deal: d.number, title: 'Unfinished', dueDate: today });
    const done = await activity({ deal: d.number, title: 'Finished', doneOn: today });
    await send('patch', `/deals/${d.number}`, { ownerId: colleague.id }, manager.cookie).expect(200);
    const { body } = await get(`/activities?deal=${d.number}`, colleague.cookie).expect(200);
    expect(body.items.map((a: { id: string; owner: { id: string } }) => [a.id, a.owner.id])).toEqual([
      [todo.id, colleague.id],
      [done.id, sales.id],
    ]);
  });

  it('emails each person once what is due', async () => {
    const reminders = app.get(ActivitiesService);
    const d = await deal('Reminders', {}, manager.cookie);
    const late = await activity({ deal: d.number, title: `Late ${run}`, dueDate: daysBefore(today, 1), ownerId: manager.id }, admin);
    await activity({ company: acme.number, title: `Due ${run}`, dueDate: today, ownerId: manager.id });
    await activity({ company: acme.number, title: `Later ${run}`, dueDate: daysBefore(today, -1), ownerId: manager.id });
    const finished = await activity({ company: acme.number, title: `Finished ${run}`, dueDate: today, ownerId: manager.id });
    // Set by themselves for today: they know.
    await activity({ company: acme.number, title: `Own ${run}`, dueDate: today, ownerId: manager.id }, manager.cookie);

    // Not before the working day starts.
    expect(await reminders.remind(new Date(`${today}T05:00:00+05:30`))).toEqual({ people: 0, activities: 0 });
    await reminders.remind(morning);
    // Done between the reminder and its email: left out.
    await send('patch', `/activities/${finished.id}`, { doneOn: today }).expect(200);
    await deliverEmails(app);
    expect(inbox(manager)).toHaveLength(1);
    const [mail] = inbox(manager);
    expect(mail.subject).toBe('2 follow-ups due');
    expect(mail.text).toContain(`Late ${run}`);
    expect(mail.text).toContain(`Due ${run}`);
    expect(mail.text).toContain('/crm/follow-ups');
    for (const word of ['Later', 'Finished', 'Own']) expect(mail.text).not.toContain(`${word} ${run}`);

    await reminders.remind(morning);
    await deliverEmails(app);
    expect(inbox(manager)).toHaveLength(1);

    // Another day, so another reminder.
    await send('patch', `/activities/${late.id}`, { dueDate: today }, admin).expect(200);
    await reminders.remind(morning);
    await deliverEmails(app);
    expect(inbox(manager)).toHaveLength(2);
    expect(inbox(manager).at(-1)!.subject).toBe(`Follow-up due: Late ${run}`);
    expect((await get('/activities?overdue=true&owner=me', manager.cookie)).body.total).toBe(0);
  });

  it('forecasts the quarter to the paisa, and says which deals have gone quiet', async () => {
    // Somebody new, so only these deals count.
    const seller = await createUser(app, admin, ['sales']);
    const quarter = quarterOf(today);
    const mine = (title: string, body: object) => deal(title, body, seller.cookie);
    const won = await mine('Won', { value: '1000.10', expectedClose: today });
    await send('patch', `/deals/${won.number}`, { stageId: stage('Won') }, seller.cookie).expect(200);
    const lost = await mine('Lost', { value: '500' });
    await send('patch', `/deals/${lost.number}`, { stageId: stage('Lost'), lostReason: 'Price' }, seller.cookie).expect(200);
    const due = await mine('Due', { value: '333.33', expectedClose: quarter.to, stageId: stage('Proposal') });
    await mine('Next quarter', { value: '9000', expectedClose: daysBefore(quarter.to, -1) });
    const undated = await mine('Undated', { value: '70' });

    // Half of 333.33 is 166.665, which rounds up.
    expect(due.stage.probability).toBe(50);
    const { body } = await get('/deals/figures', seller.cookie).expect(200);
    expect(body).toMatchObject({
      currency: 'INR',
      everyone: false,
      quarter,
      pipeline: { count: 3, value: '9403.33' },
      forecast: { won: { count: 1, value: '1000.10' }, open: { count: 1, value: '333.33', weighted: '166.67' }, total: '1166.77', undated: 1 },
      winRate: { won: 1, lost: 1, percent: 50 },
      quiet: { total: 0, items: [] },
    });

    // Untouched for three weeks: one has had a call since, one hasn't.
    const db = app.get<Db>(getDrizzleToken());
    for (const id of [due.id, undated.id]) await db.update(deals).set({ updatedAt: sql`now() - interval '21 days'` }).where(eq(deals.id, id));
    await activity({ deal: due.number, doneOn: daysBefore(today, 3) }, seller.cookie);
    // Planning one isn't doing it.
    await activity({ deal: undated.number, dueDate: daysBefore(today, -3) }, seller.cookie);
    const { body: later } = await get('/deals/figures', seller.cookie).expect(200);
    expect(later.quiet).toMatchObject({ total: 1, items: [{ number: undated.number, lastTouch: daysBefore(today, 21) }] });

    expect((await get('/deals?quiet=true', seller.cookie).expect(200)).body.items.map((d: { number: string }) => d.number)).toEqual([undated.number]);

    const { body: all } = await get('/deals/figures', manager.cookie).expect(200);
    expect(all.everyone).toBe(true);
    expect(all.quiet.items.map((d: { number: string }) => d.number)).toContain(undated.number);
    expect(all.pipeline.count).toBeGreaterThan(3);
    await get('/deals/figures', agent.cookie).expect(403);
  });

  it('forgets what was written about an erased contact', async () => {
    const secret = `secret-${run}`;
    const person = (await post('/contacts', { name: 'Forget Me', company: acme.number }).expect(201)).body;
    const made = await activity({ contactId: person.id, title: `About ${secret}`, notes: secret });
    await send('patch', `/activities/${made.id}`, { notes: `${secret} too` }).expect(200);
    await post(`/contacts/${person.id}/erase`, {}, admin).expect(200);
    expect((await get(`/activities?contact=${person.id}`)).body.items).toMatchObject([{ title: 'Erased', notes: '' }]);
    const db = app.get<Db>(getDrizzleToken());
    const { rows } = await db.execute<{ n: number }>(sql`select (select count(*) from audit_log a where a::text like ${`%${secret}%`})::int + (select count(*) from activities a where a::text like ${`%${secret}%`})::int as n`);
    expect(rows[0].n).toBe(0);
  });

  it('comes along in a clone, masked when asked', async () => {
    const title = `Clone call ${run}`;
    await activity({ company: acme.number, title, notes: title });
    const file = (await get('/clones/export?mode=test&maskText=true', admin).buffer(true).parse(binary).expect(200)).body as Buffer;
    const email = `follow-copy-${run}@example.com`;
    let req = http().post('/api/clones/restore').set('Cookie', admin).attach('file', file, 'workspace.flowdesk-clone');
    for (const [k, v] of Object.entries({ name: `Follow copy ${run}`, trust: 'true', adminName: 'Copy Admin', adminEmail: email, adminPassword: 'copy-password-123' })) req = req.field(k, v);
    await req.expect(201);
    const { body } = await get('/activities?pageSize=100', await signIn(app, email, 'copy-password-123')).expect(200);
    expect(body.total).toBe((await get('/activities?pageSize=1', admin)).body.total);
    expect(JSON.stringify(body)).not.toContain(title);
    expect(body.items.map((a: { title: string }) => a.title)).toContain('Activity: call');
  });
});
