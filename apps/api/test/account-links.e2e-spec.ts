import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { createUser, type TestUser } from './helpers.js';
import { hrWorkspace, next, type HrWorkspace } from './hr-helpers.js';

/** Accounts and employee records made from one another, without opening anyone's private details to an admin. */
describe('accounts and employee records (e2e)', () => {
  let w: HrWorkspace;
  const mail = () => `person-${randomUUID().slice(0, 8)}@example.com`;
  const record = async (body: object) => (await w.send('post', '/hr/employees', { name: 'Asha Rao', joinedOn: '2020-01-06', ...body }, w.hr.cookie).expect(201)).body as { number: string; id: string };
  const account = (body: object, cookie = w.admin) => w.send('post', '/users', { name: 'Asha Rao', ...body }, cookie);

  beforeAll(async () => (w = await hrWorkspace()));
  afterAll(() => w?.close());

  it('makes an account for an employee, at their work email and by link only', async () => {
    const email = mail();
    const e = await record({ workEmail: email });
    const waiting = (await w.get('/users/employees-without-account', w.admin).expect(200)).body;
    expect(waiting).toContainEqual({ number: e.number, name: 'Asha Rao', workEmail: email, jobTitle: '' });
    // An admin who knew the password, or chose the address, could open the private details.
    await account({ email, employee: e.number, password: 'a-known-password-1' }).expect(400);
    await account({ email: mail(), employee: e.number }).expect(400);
    const { body: made } = await account({ email: email.toUpperCase(), employee: e.number }).expect(201);
    expect(made).toMatchObject({ email, linkSent: true, employee: { number: e.number } });
    expect((await w.get(`/hr/employees/${e.number}`, w.hr.cookie).expect(200)).body.account).toMatchObject({ id: made.id });
    expect((await w.get(`/hr/employees/${e.number}/log`, w.hr.cookie).expect(200)).body[0]).toMatchObject({ actor: 'HR Admin', action: 'updated', changes: { userId: { from: null, to: email } } });
    expect((await w.get('/users', w.admin).expect(200)).body.find((u: { id: string }) => u.id === made.id).employee).toEqual({ number: e.number, name: 'Asha Rao' });
    await account({ email, employee: e.number }).expect(400);
    // The admin still sees no more of the record than any colleague.
    expect((await w.get(`/hr/employees/${e.number}`, w.admin).expect(200)).body).not.toHaveProperty('account');
  });

  it('offers only employees the person asking can see, who can have an account', async () => {
    const later = await record({ workEmail: mail(), joinedOn: next(1) });
    const noEmail = await record({});
    const gone = await record({ workEmail: mail(), status: 'left', lastWorkingDay: '2024-01-31' });
    const numbers = (await w.get('/users/employees-without-account', w.admin).expect(200)).body.map((x: { number: string }) => x.number);
    for (const hidden of [later, noEmail, gone]) {
      expect(numbers).not.toContain(hidden.number);
      await account({ email: mail(), employee: hidden.number }).expect(400);
    }
    await w.get('/users/employees-without-account', w.worker.cookie).expect(403);
  });

  it('makes records from accounts, and links those whose record was there first', async () => {
    const people: TestUser[] = [await createUser(w.app, w.admin), await createUser(w.app, w.admin)];
    const emails = new Map(((await w.get('/hr/accounts', w.hr.cookie).expect(200)).body as { id: string; email: string }[]).map((a) => [a.id, a.email]));
    const waiting = await record({ workEmail: emails.get(people[1].id) });
    const from = (userIds: string[], cookie = w.hr.cookie) => w.send('post', '/hr/employees/from-accounts', { userIds }, cookie);
    await from([people[0].id], w.admin).expect(403);
    await from([people[0].id, randomUUID()]).expect(400);
    // All or none.
    await from([people[0].id, w.worker.id]).expect(409);
    expect((await from(people.map((p) => p.id)).expect(200)).body).toEqual({ created: 1, linked: 1 });
    const after = (await w.get('/hr/accounts', w.hr.cookie).expect(200)).body as { id: string; employee: string | null }[];
    expect(after.find((a) => a.id === people[1].id)!.employee).toBe(waiting.number);
    const mine = (await w.get('/hr/me', people[0].cookie).expect(200)).body.number;
    expect((await w.get(`/hr/employees/${mine}`, w.hr.cookie).expect(200)).body.workEmail).toBe(emails.get(people[0].id));
    await from([people[0].id]).expect(409);
  });

  it('shows someone’s assets to them, those above them and HR', async () => {
    const classId = (await w.get('/asset-classes', w.admin).expect(200)).body[0].id as string;
    const { body: laptop } = await w.send('post', '/assets', { name: 'Laptop', classId, ownerId: w.worker.id }, w.admin).expect(201);
    for (const p of [w.worker, w.lead, w.boss, w.hr]) expect((await w.get(`/hr/employees/${w.worker.number}/assets`, p.cookie).expect(200)).body).toMatchObject([{ tag: laptop.tag, name: 'Laptop' }]);
    await w.get(`/hr/employees/${w.worker.number}/assets`, w.colleague.cookie).expect(403);
    await w.get(`/hr/employees/${w.worker.number}/assets`, w.admin).expect(403);
    await w.db.execute(sql`update assets set status = 'retired' where id = ${laptop.id}`);
    expect((await w.get(`/hr/employees/${w.worker.number}/assets`, w.worker.cookie).expect(200)).body).toEqual([]);
  });
});
