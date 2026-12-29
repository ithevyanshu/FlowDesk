import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signIn, type TestUser } from './helpers.js';

/** The customer's side of the CRM: what's shared with them, what they ask, and what stays inside. */
describe('The CRM portal (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let owner: TestUser;
  let acme: { number: string };
  let globex: { number: string };
  let ana: { id: string; cookie: string };
  let ben: { id: string; cookie: string };
  let gil: { id: string; cookie: string };
  const run = randomUUID().slice(0, 8);
  const SECRET = `Secret${run}`;
  const send = (method: 'post' | 'patch' | 'put' | 'delete', path: string, body: object = {}, cookie = admin) => request(app.getHttpServer())[method](`/api${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie = admin) => request(app.getHttpServer()).get(`/api${path}`).set('Cookie', cookie);
  const made = async (path: string, body: object, cookie = admin) => (await send('post', path, body, cookie).expect(201)).body;
  const home = async (cookie: string) => (await get('/crm-portal', cookie).expect(200)).body;
  const customer = async (name: string, company: string | null) => {
    const contact = await made('/contacts', { name, email: `${name.toLowerCase()}-${run}@example.com`, company, jobTitle: 'Buyer', notes: SECRET });
    const { body } = await send('put', `/contacts/${contact.id}/portal`, { companyTickets: false }).expect(200);
    return { id: contact.id as string, cookie: await signIn(app, contact.email, body.temporaryPassword) };
  };

  beforeAll(async () => {
    app = await createApp();
    const res = await request(app.getHttpServer())
      .post('/api/signup')
      .send({ organisation: { name: `Crm portal ${run}`, kind: 'company' }, admin: { name: 'Portal Admin', email: `crmportal-${run}@example.com`, password: 'crm-password-123' }, timeZone: 'Asia/Kolkata' })
      .expect(201);
    admin = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
    await send('patch', '/organisation', { crmEnabled: true }).expect(200);
    owner = await createUser(app, admin, ['sales']);
    acme = await made('/companies', { name: `Acme ${run}`, website: 'https://acme.example', description: SECRET, ownerId: owner.id });
    globex = await made('/companies', { name: `Globex ${run}` });
    await made('/contacts', { name: 'Quiet Colleague', company: acme.number });
    [ana, ben, gil] = [await customer('Ana', acme.number), await customer('Ben', acme.number), await customer('Gil', globex.number)];
  });
  afterAll(() => app?.close());

  it('shows a customer their company, and nothing the workspace keeps to itself', async () => {
    await made('/deals', { title: `${SECRET} deal`, company: acme.number });
    const seen = await home(ana.cookie);
    expect(seen).toMatchObject({ me: { name: 'Ana', jobTitle: 'Buyer' }, company: { name: `Acme ${run}`, website: 'https://acme.example' }, colleagues: [{ name: 'Ben' }] });
    expect(seen.company.manager).toBeTruthy();
    expect(Object.keys(seen.company).sort()).toEqual(['address', 'manager', 'name', 'website']);
    expect(JSON.stringify(seen)).not.toMatch(new RegExp(`${SECRET}|Quiet`));
    // It's for customers: the workspace's own people have the CRM.
    for (const cookie of [admin, owner.cookie]) await get('/crm-portal', cookie).expect(403);
  });

  it('shows what was shared, to those it was shared with', async () => {
    const add = (title: string, more: object) => made('/activities', { kind: 'meeting', title, notes: SECRET, ...more });
    const deal = await made('/deals', { title: 'Laptops', company: acme.number });
    await add('Yearly review', { company: acme.number, shared: true, customerNote: 'Room 4' });
    await add('Demo', { deal: deal.number, shared: true });
    await add('Just Ana', { contactId: ana.id, shared: true });
    const inside = await add('Kept inside', { company: acme.number });
    const titles = async (cookie: string) => (await home(cookie)).shared.map((a: { title: string }) => a.title).sort();
    expect(await titles(ana.cookie)).toEqual(['Demo', 'Just Ana', 'Yearly review']);
    expect(await titles(ben.cookie)).toEqual(['Demo', 'Yearly review']);
    expect(await titles(gil.cookie)).toEqual([]);
    const seen = await home(ana.cookie);
    expect(JSON.stringify(seen)).not.toContain(SECRET);
    expect(seen.shared.find((a: { title: string }) => a.title === 'Yearly review').note).toBe('Room 4');
    await send('patch', `/activities/${inside.id}`, { shared: true }).expect(200);
    expect(await titles(ben.cookie)).toContain('Kept inside');
    // At another company, they leave the old one's behind.
    await send('patch', `/contacts/${ana.id}`, { company: globex.number }).expect(200);
    expect(await titles(ana.cookie)).toEqual([]);
    await send('patch', `/contacts/${ana.id}`, { company: acme.number }).expect(200);
  });

  it('gives what a customer asks to whoever looks after them, and brings back the answer', async () => {
    await send('post', '/crm-portal/requests', { about: 'refund', title: 'x' }, ana.cookie).expect(400);
    await send('post', '/crm-portal/requests', { about: 'sales', title: 'Ten laptops', message: 'By March?' }, ana.cookie).expect(201);
    await send('post', '/crm-portal/requests', { about: 'question', title: 'Who do I call?' }, gil.cookie).expect(201);
    const theirs = (await get('/activities?asked=true&state=open', owner.cookie).expect(200)).body.items;
    const ask = theirs.find((a: { title: string }) => a.title === 'Ten laptops');
    expect(ask).toMatchObject({ asked: 'sales', notes: 'By March?', owner: { id: owner.id }, contact: { id: ana.id }, company: { number: acme.number }, canEdit: true });
    expect(theirs.find((a: { title: string }) => a.title === 'Who do I call?').owner).toBeNull();
    await send('patch', `/activities/${ask.id}`, { shared: false }, owner.cookie).expect(400);
    await send('patch', `/activities/${ask.id}`, { doneOn: ask.dueDate, customerNote: 'Offer sent', notes: SECRET }, owner.cookie).expect(200);
    const seen = await home(ana.cookie);
    expect(seen.asked).toEqual([expect.objectContaining({ title: 'Ten laptops', answer: 'Offer sent', doneOn: ask.dueDate })]);
    expect(JSON.stringify(seen)).not.toContain(SECRET);
    expect((await home(ben.cookie)).asked).toEqual([]);
  });

  it('stops at twenty waiting, and forgets what an erased contact asked', async () => {
    for (let i = 0; i < 20; i++) await send('post', '/crm-portal/requests', { about: 'question', title: `Question ${i}` }, ben.cookie).expect(201);
    await send('post', '/crm-portal/requests', { about: 'question', title: 'One more' }, ben.cookie).expect(409);
    await send('post', `/contacts/${ben.id}/erase`).expect((r) => expect([200, 201]).toContain(r.status));
    await get('/crm-portal', ben.cookie).expect((r) => expect([401, 403]).toContain(r.status));
    const left = (await get('/activities?asked=true&pageSize=100').expect(200)).body.items;
    expect(JSON.stringify(left)).not.toContain('Question 1');
  });
});
