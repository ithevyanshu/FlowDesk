import { eq } from 'drizzle-orm';
import { reviews } from '../src/database/schema.js';
import { HrDaily } from '../src/hr/hr.jobs.js';
import { deliverEmails, mailbox } from './helpers.js';
import { hrWorkspace, plus, today, type HrPerson, type HrWorkspace } from './hr-helpers.js';

describe('Goals and reviews (e2e)', () => {
  let w: HrWorkspace;
  let cycle: string;
  let mine: string;
  const round = { name: 'Second half', fromDay: '2026-07-01', toDay: '2026-12-31', selfDue: plus(today(), 5), managerDue: plus(today(), 10), selfQuestions: ['What went well?', 'What next?'], managerQuestions: ['How did it go?'], ratings: ['Below', 'Good', 'Great'] };
  const self = (id: string, body: object, who: { cookie: string }) => w.send('put', `/hr/reviews/${id}/self`, body, who.cookie);
  const manage = (id: string, body: object, who: { cookie: string }) => w.send('put', `/hr/reviews/${id}/manager`, body, who.cookie);
  const read = (id: string, who: { cookie: string }) => w.get(`/hr/reviews/${id}`, who.cookie);
  const reviewOf = async (who: HrPerson) => (await w.get('/hr/reviews/mine', who.cookie).expect(200)).body.mine[0].id as string;

  beforeAll(async () => {
    w = await hrWorkspace();
  });
  afterAll(() => w?.close());

  it('keeps goals between the person, those above them and HR', async () => {
    const { worker, lead, boss, hr, colleague, admin, send, get } = w;
    const path = `/hr/employees/${worker.number}/goals`;
    await send('post', path, { title: 'Learn the network', dueOn: plus(today(), 60) }, worker.cookie).expect(201);
    const { body } = await send('post', path, { title: 'Close old tickets' }, lead.cookie).expect(201);
    expect(body).toHaveLength(2);
    const id = body.find((g: { title: string }) => g.title === 'Close old tickets').id;
    for (const who of [boss, hr]) expect((await get(path, who.cookie).expect(200)).body).toHaveLength(2);
    for (const cookie of [colleague.cookie, admin]) {
      await get(path, cookie).expect(403);
      await send('post', path, { title: 'Mine now' }, cookie).expect(403);
      await send('patch', `/hr/goals/${id}`, { state: 'done' }, cookie).expect(404);
      await send('delete', `/hr/goals/${id}`, undefined, cookie).expect(404);
    }
    await send('patch', `/hr/goals/${id}`, { progress: 101 }, worker.cookie).expect(400);
    const { body: after } = await send('patch', `/hr/goals/${id}`, { state: 'done' }, worker.cookie).expect(200);
    expect(after.find((g: { id: string }) => g.id === id)).toMatchObject({ state: 'done', progress: 100 });
  });

  it('opens a round for everyone, HR only', async () => {
    const { hr, lead, admin, worker, send, get, app } = w;
    for (const cookie of [lead.cookie, admin]) await send('post', '/hr/reviews/cycles', round, cookie).expect(403);
    await send('post', '/hr/reviews/cycles', { ...round, managerDue: today() }, hr.cookie).expect(400);
    await send('post', '/hr/reviews/cycles', { ...round, ratings: ['Only one'] }, hr.cookie).expect(400);
    const { body } = await send('post', '/hr/reviews/cycles', round, hr.cookie).expect(201);
    expect(body[0]).toMatchObject({ people: 5, selfDone: 0, managerDone: 0 });
    cycle = body[0].id;
    await send('post', '/hr/reviews/cycles', { ...round, name: 'SECOND HALF' }, hr.cookie).expect(409);
    mine = await reviewOf(worker);
    expect((await get('/hr/reviews/mine', lead.cookie)).body.team).toMatchObject([{ id: mine }]);
    await deliverEmails(app);
    expect(mailbox(app).filter({ to: worker.email }).some((m) => m.subject === 'Your review: Second half')).toBe(true);
  });

  it('keeps each side’s draft to itself', async () => {
    const { worker, lead, boss, hr, colleague, admin, db } = w;
    for (const who of [colleague, { cookie: admin }]) await read(mine, who).expect(404);
    await self(mine, { answers: ['only one'], done: false }, worker).expect(400);
    await self(mine, { answers: ['My secret draft', ''], done: false }, worker).expect(200);
    await self(mine, { answers: ['x', 'y'], done: true }, lead).expect(403);
    for (const who of [lead, boss, hr]) expect((await read(mine, who).expect(200)).body).toMatchObject({ self: null });
    await self(mine, { answers: ['Half done', ''], done: true }, worker).expect(400);

    await manage(mine, { answers: ['Early thoughts'], rating: 'Good', done: false }, lead).expect(200);
    for (const who of [worker, boss, hr]) expect((await read(mine, who).expect(200)).body).toMatchObject({ manager: null });
    for (const who of [worker, boss, hr]) await manage(mine, { answers: ['Me'], rating: 'Great', done: true }, who).expect(403);
    const [kept] = await db.select().from(reviews).where(eq(reviews.id, mine));
    expect(`${kept.self}${kept.manager}`).not.toMatch(/secret|thoughts|Good/);
  });

  it('finishes one side, then the other, then the person answers once', async () => {
    const { worker, lead, hr, boss, app, send, get } = w;
    await self(mine, { answers: ['The rollout', 'More rollouts'], done: true }, worker).expect(200);
    await self(mine, { answers: ['Changed', 'my mind'], done: true }, worker).expect(409);
    expect((await read(mine, lead).expect(200)).body).toMatchObject({ self: { answers: ['The rollout', 'More rollouts'] }, may: { writeManager: true } });
    await send('post', `/hr/reviews/${mine}/read`, {}, worker.cookie).expect(409);
    await manage(mine, { answers: ['Very well'], rating: null, done: true }, lead).expect(400);
    await manage(mine, { answers: ['Very well'], rating: 'Superb', done: true }, lead).expect(400);
    await manage(mine, { answers: ['Very well'], rating: 'Great', done: true }, lead).expect(200);
    await manage(mine, { answers: ['Badly'], rating: 'Below', done: true }, lead).expect(409);
    expect((await read(mine, worker).expect(200)).body).toMatchObject({ manager: { answers: ['Very well'], rating: 'Great' }, may: { reply: true } });
    await send('post', `/hr/reviews/${mine}/read`, { reply: 'x' }, lead.cookie).expect(403);
    await send('post', `/hr/reviews/${mine}/read`, { reply: 'Thank you' }, worker.cookie).expect(200);
    await send('post', `/hr/reviews/${mine}/read`, { reply: 'Again' }, worker.cookie).expect(409);
    expect((await read(mine, boss).expect(200)).body.reply).toBe('Thank you');

    await read(mine, hr).expect(200);
    const log = (await get(`/hr/employees/${worker.number}/log`, worker.cookie)).body as { action: string }[];
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(['review_finished', 'review_read']));
    await deliverEmails(app);
    const mail = mailbox(app).filter({ to: worker.email }).find((m) => m.subject?.startsWith('Your review is ready'));
    expect(mail?.html).toBeTruthy();
    expect(mail!.html).not.toContain('Great');
  });

  it('gives HR the review of someone with no manager, but never their own', async () => {
    const { boss, hr } = w;
    const top = await reviewOf(boss);
    await manage(top, { answers: ['Fine'], rating: 'Good', done: true }, boss).expect(403);
    await manage(top, { answers: ['Fine'], rating: 'Good', done: true }, hr).expect(200);
    const own = await reviewOf(hr);
    await manage(own, { answers: ['Superb'], rating: 'Great', done: true }, hr).expect(403);
  });

  it('reminds each side once, and stops when the round is closed', async () => {
    const { app, lead, hr, colleague, send } = w;
    const due = plus(today(), 11);
    const count = async (to: string, subject: string) => {
      await deliverEmails(app);
      return mailbox(app).filter({ to }).filter((m) => m.subject === subject).length;
    };
    await app.get(HrDaily).run(due);
    await app.get(HrDaily).run(due);
    expect(await count(lead.email, 'Your part of Second half is due')).toBe(1);
    expect((await send('post', `/hr/reviews/cycles/${cycle}/close`, {}, hr.cookie).expect(200)).body[0]).toMatchObject({ selfDone: 1, managerDone: 2 });
    await self(await reviewOf(colleague), { answers: ['a', 'b'], done: true }, colleague).expect(409);
    expect((await read(mine, w.worker).expect(200)).body.manager.rating).toBe('Great');
  });
});
