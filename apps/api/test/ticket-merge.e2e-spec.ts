import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { createApp, createUser, deliverEmails, mailbox, signInAdmin, type TestUser } from './helpers.js';

describe('Merging duplicate tickets (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let ana: TestUser;
  let ben: TestUser;
  let cara: TestUser;
  let agent: TestUser;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, who = agent) => http().post(`/api${path}`).set('Cookie', who.cookie).send(body);
  const get = (path: string, who = agent) => http().get(`/api${path}`).set('Cookie', who.cookie);
  const raise = async (who: TestUser, title: string, body: object = {}): Promise<{ id: string; number: string }> =>
    (await post('/tickets', { type: 'incident', title, ...body }, who).expect(201)).body;
  const merge = (from: { number: string }, into: { number: string }, who = agent) => post(`/tickets/${from.number}/merge`, { into: into.number }, who);

  beforeAll(async () => {
    app = await createApp();
    await app.get<Db>(getDrizzleToken()).execute(sql`delete from nest_outbox.messages`);
    admin = await signInAdmin(app);
    [ana, ben, cara, agent] = await Promise.all([createUser(app, admin), createUser(app, admin), createUser(app, admin), createUser(app, admin, ['agent'])]);
  });
  afterAll(() => app?.close());

  it('closes the duplicate and carries its conversation, people and clocks over', async () => {
    const [keep, dup] = [await raise(ana, 'Mail is down'), await raise(ben, 'Cannot send mail')];
    await http()
      .post(`/api/tickets/${dup.number}/comments`)
      .set('Cookie', ben.cookie)
      .field('body', 'Here is the error')
      .field('internal', 'false')
      .attach('files', Buffer.from('the error'), 'error.txt')
      .expect(201);
    await post(`/tickets/${dup.number}/comments`, { body: 'Looks like the relay', internal: true }).expect(201);
    await post(`/tickets/${dup.number}/affected`, { userId: cara.id }).expect(200);
    await deliverEmails(app);
    mailbox(app).clear();

    const { body: kept } = await merge(dup, keep).expect(200);
    expect(kept).toMatchObject({ number: keep.number, merged: [{ number: dup.number }] });
    expect(kept.affected.map((p: { id: string }) => p.id).sort()).toEqual([ben.id, cara.id].sort());

    const { body: closed } = await get(`/tickets/${dup.number}`).expect(200);
    expect(closed).toMatchObject({ status: 'closed', resolutionNote: `Duplicate of ${keep.number}`, mergedInto: { number: keep.number }, allowedTransitions: [], canMerge: false });
    expect(closed.slas.length).toBeGreaterThan(0);
    expect(closed.slas.every((s: { stoppedAt: string | null }) => s.stoppedAt)).toBe(true);
    await post(`/tickets/${dup.number}/transitions`, { to: 'in_progress', note: 'Again' }, ben).expect(400);

    const { body: talk } = await get(`/tickets/${keep.number}/comments`).expect(200);
    expect(talk.map((c: { body: string; internal: boolean; mergedFrom: string; author: { id: string } }) => [c.body, c.internal, c.mergedFrom, c.author.id])).toEqual([
      ['Here is the error', false, dup.number, ben.id],
      ['Looks like the relay', true, dup.number, agent.id],
    ]);
    await get(`/tickets/${keep.number}/attachments/${talk[0].attachments[0].id}`, ben).expect(200);

    // Both histories say so.
    const actions = async (n: string) => (await get(`/tickets/${n}/activity`)).body.map((a: { action: string }) => a.action);
    expect(await actions(dup.number)).toContain('merged_into');
    expect(await actions(keep.number)).toContain('merged');

    // The duplicate's requester is told once, with a link.
    await deliverEmails(app);
    const told = mailbox(app).filter({ to: ben.email });
    expect(told).toHaveLength(1);
    expect(told[0].subject).toContain(dup.number);
    expect(told[0].html).toContain(`/tickets/${keep.number}`);
    expect(mailbox(app).filter({ to: ana.email })).toHaveLength(0);

    // They follow the surviving ticket from now on, without seeing work notes or who else is affected.
    const { body: theirs } = await get(`/tickets/${keep.number}`, ben).expect(200);
    expect(theirs).toMatchObject({ affectsMe: true, affected: [], canComment: true, canEdit: false, allowedTransitions: [] });
    expect((await get(`/tickets/${keep.number}/comments`, ben)).body).toHaveLength(1);
    expect((await get('/tickets?requester=involved', ben)).body.items.map((t: { number: string }) => t.number)).toContain(keep.number);
    expect((await get('/tickets?requester=me', ben)).body.items.map((t: { number: string }) => t.number)).not.toContain(keep.number);
    mailbox(app).clear();
    await post(`/tickets/${keep.number}/comments`, { body: 'Fixed soon', internal: false }).expect(201);
    await deliverEmails(app);
    for (const who of [ana, ben, cara]) expect(mailbox(app).filter({ to: who.email })).toHaveLength(1);
  });

  it('moves subtasks and child tickets, without making a ring', async () => {
    const [keep, dup, child] = [await raise(ana, 'Wi-Fi drops'), await raise(ben, 'Wi-Fi bad'), await raise(cara, 'No Wi-Fi in room 4')];
    const groups = (await get('/groups')).body;
    const { body: sub } = await post(`/tickets/${dup.number}/subtasks`, { title: 'Check the access point', assignedGroupId: groups[0].id }).expect(201);
    await post(`/tickets/${dup.number}/children`, { ticket: child.number }).expect(200);
    // The surviving ticket sits under the duplicate's child.
    await post(`/tickets/${child.number}/children`, { ticket: keep.number }).expect(200);
    const { body: kept } = await merge(dup, keep).expect(200);
    expect(kept).toMatchObject({ parent: null, openSubtasks: [sub.number] });
    expect(kept.children.map((c: { number: string }) => c.number)).toEqual([child.number]);
    expect((await get(`/subtasks/${sub.number}`)).body.parent.number).toBe(keep.number);
  });

  it('sends earlier duplicates along to the ticket that survives', async () => {
    const [a, b, c] = [await raise(ana, 'Slow laptop'), await raise(ben, 'Laptop crawling'), await raise(cara, 'Laptops slow')];
    await merge(a, b).expect(200);
    const { body: kept } = await merge(b, c).expect(200);
    expect(kept.merged.map((m: { number: string }) => m.number)).toEqual([a.number, b.number]);
    expect((await get(`/tickets/${a.number}`)).body).toMatchObject({ mergedInto: { number: c.number }, resolutionNote: `Duplicate of ${c.number}` });
    expect((await get(`/tickets/${c.number}`, ana).expect(200)).body.affectsMe).toBe(true);
  });

  it('refuses a ticket merged into itself, its own duplicate, a closed ticket or another type', async () => {
    const [keep, dup, other] = [await raise(ana, 'Printer jam'), await raise(ben, 'Printer stuck'), await raise(cara, 'Printer again')];
    await merge(keep, keep).expect(400);
    await merge(dup, keep).expect(200);
    expect((await merge(keep, dup).expect(400)).body.message).toContain('already a duplicate');
    expect((await merge(other, dup).expect(400)).body.message).toContain('closed');
    await merge(dup, other).expect(400);
    const req = await raise(ana, 'A new screen', { type: 'service_request' });
    expect((await merge(req, keep).expect(400)).body.message).toContain('incident into an incident');
  });

  it('is for staff who can change both tickets, and one of two opposite merges wins', async () => {
    const [x, y] = [await raise(ana, 'Phone dead'), await raise(ana, 'Phone off')];
    await merge(x, y, ana).expect(403);
    await merge(x, y, ben).expect(404);
    const codes = (await Promise.all([merge(x, y), merge(y, x)])).map((r) => r.status).sort((m, n) => m - n);
    expect(codes[0]).toBe(200);
    expect(codes[1]).toBeGreaterThanOrEqual(400);
    expect(codes[1]).toBeLessThan(500);
  });
});
