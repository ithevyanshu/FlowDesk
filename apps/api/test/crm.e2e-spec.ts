import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { createApp, createUser, signIn, type TestUser } from './helpers.js';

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

// Workspaces of its own: the CRM is a workspace's switch, so the seeded one stays as others expect it.
describe('CRM (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let other: string;
  let agent: TestUser;
  let requester: TestUser;
  const run = randomUUID().slice(0, 8);
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch', path: string, body: object = {}, cookie = agent.cookie) => http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const post = (path: string, body: object = {}, cookie = agent.cookie) => send('post', path, body, cookie);
  const get = (path: string, cookie = agent.cookie) => http().get(`/api${path}`).set('Cookie', cookie);
  const workspace = async (who: string) =>
    cookieOf(
      await http()
        .post('/api/signup')
        .send({
          organisation: { name: `${who} ${run}`, kind: 'company' },
          admin: { name: `${who} Admin`, email: `${who.toLowerCase()}-${run}@example.com`, password: 'crm-password-123' },
          timeZone: 'Asia/Kolkata',
        })
        .expect(201),
    );
  const company = async (name: string, body: object = {}) => (await post('/companies', { name, ...body }).expect(201)).body;
  const contact = async (name: string, body: object = {}) => (await post('/contacts', { name, ...body }).expect(201)).body;

  beforeAll(async () => {
    app = await createApp();
    [admin, other] = [await workspace('Crm'), await workspace('Other')];
    [agent, requester] = await Promise.all([createUser(app, admin, ['agent']), createUser(app, admin)]);
  });
  afterAll(() => app?.close());

  it('stays out of sight until an admin turns it on', async () => {
    for (const path of ['/companies', '/contacts', '/companies/similar?name=x', '/export/companies?format=csv']) await get(path).expect(403);
    await get('/companies', admin).expect(403);
    expect((await get('/me')).body.access.companies).toMatchObject({ read: false, create: false, write: false });
    expect((await get('/acl-rules', admin)).body.tables).not.toContain('companies');
    expect((await get('/tables')).body).not.toHaveProperty('companies');

    await send('patch', '/organisation', { crmEnabled: true }).expect(403);
    expect((await send('patch', '/organisation', { crmEnabled: true }, admin).expect(200)).body.crmEnabled).toBe(true);

    expect((await get('/me')).body.access.companies).toMatchObject({ read: true, create: true, write: true });
    expect((await get('/tables')).body).toHaveProperty('companies');
    expect((await get('/acl-rules', admin)).body.rules.filter((r: { table: string }) => r.table === 'contacts')).toHaveLength(6);
    // The workspace next door hasn't.
    await get('/companies', other).expect(403);
  });

  it('is for the desk, not for requesters', async () => {
    const made = await company(`Desk only ${run}`);
    for (const path of ['/companies', `/companies/${made.number}`, `/companies/${made.number}/activity`, '/contacts']) await get(path, requester.cookie).expect(403);
    await post('/companies', { name: 'Mine' }, requester.cookie).expect(403);
    await post('/contacts', { name: 'Mine' }, requester.cookie).expect(403);
    const found = await get(`/search?q=${encodeURIComponent(`Desk only ${run}`)}`, requester.cookie).expect(200);
    expect(JSON.stringify(found.body.groups)).not.toContain(made.number);
  });

  it('keeps companies, with who owns them and what they are part of', async () => {
    const group = await company(`Group ${run}`);
    const acme = await company(`Acme ${run}`, { website: 'acme.com', domains: ['@Acme.COM', 'https://www.acme.com', 'acme.in'], ownerId: agent.id, parent: group.number });
    expect(acme).toMatchObject({
      number: expect.stringMatching(/^ACC\d{7}$/),
      status: 'prospect',
      website: 'https://acme.com',
      domains: ['acme.com', 'acme.in'],
      owner: { id: agent.id },
      parent: { number: group.number },
      canEdit: true,
    });
    await send('patch', `/companies/${acme.number}`, { status: 'customer', ownerId: null }).expect(200);
    const { body: log } = await get(`/companies/${acme.number}/activity`).expect(200);
    expect(log.map((a: { action: string }) => a.action)).toEqual(['created', 'updated']);
    expect(log[1].changes).toEqual({ status: { from: 'prospect', to: 'customer' }, owner: { from: agent.name, to: null } });

    // Not part of itself, straight away or in a circle.
    await send('patch', `/companies/${group.number}`, { parent: group.number }).expect(400);
    await send('patch', `/companies/${group.number}`, { parent: acme.number }).expect(400);
    expect((await get(`/companies/${group.number}`)).body.parts).toEqual([expect.objectContaining({ number: acme.number })]);

    for (const body of [{ domains: ['gmail.com'] }, { domains: ['not a domain'] }, { website: 'javascript:alert(1)' }, { ownerId: randomUUID() }, { parent: 'ACC9999999' }, { colour: 'red' }]) {
      const res = await post('/companies', { name: 'Nope', ...body });
      expect([400, 404]).toContain(res.status);
    }
    const mine = await get(`/companies?status=customer&owner=none&q=acme.in&sort=contacts&dir=desc`).expect(200);
    expect(mine.body.items.map((c: { number: string }) => c.number)).toEqual([acme.number]);
  });

  it('keeps contacts, and warns about look-alikes without refusing them', async () => {
    const at = await company(`Globex ${run}`, { domains: [`globex-${run}.com`] });
    const email = `Ravi@globex-${run}.com`;
    const ravi = await contact('Ravi Rao', { email, jobTitle: 'Buyer', company: at.number, noPhone: true });
    expect(ravi).toMatchObject({ email: email.toLowerCase(), company: { number: at.number }, noPhone: true, active: true, canErase: false });
    expect((await get(`/companies?q=${encodeURIComponent(`Globex ${run}`)}`)).body.items[0].contactCount).toBe(1);

    const { body: like } = await get(`/contacts/similar?email=${encodeURIComponent(email)}`).expect(200);
    expect(like).toMatchObject({ contacts: [{ id: ravi.id }], companies: [{ number: at.number }] });
    expect((await get(`/contacts/similar?email=${encodeURIComponent(email)}&not=${ravi.id}`)).body.contacts).toEqual([]);
    expect((await get(`/companies/similar?name=${encodeURIComponent(`GLOBEX ${run}`)}`)).body).toHaveLength(1);
    expect((await get(`/companies/similar?domains=junk,globex-${run}.com`)).body).toHaveLength(1);
    await contact('Ravi again', { email });

    // One account stands for one contact.
    await contact('Linked', { userId: requester.id });
    await post('/contacts', { name: 'Linked too', userId: requester.id }).expect(409);

    await send('patch', `/contacts/${ravi.id}`, { active: false }).expect(200);
    const { body: left } = await get(`/contacts?active=false&company=${at.number}`).expect(200);
    expect(left.items.map((c: { id: string }) => c.id)).toEqual([ravi.id]);
    const filtered = await get(`/contacts?filter=${encodeURIComponent(`companyLIKEglobex ${run}^active=false`)}`).expect(200);
    expect(filtered.body.items.map((c: { id: string }) => c.id)).toEqual([ravi.id]);
    // One column for each of the list's own fields.
    await get(`/companies?filter=${encodeURIComponent(`contacts=0^ownerISEMPTY^parentISEMPTY^domainsLIKEglobex-${run}`)}`).expect(200);
  });

  it('keeps each workspace’s customers to itself', async () => {
    const acme = await company(`Private ${run}`);
    const person = await contact(`Private person ${run}`);
    await send('patch', '/organisation', { crmEnabled: true }, other).expect(200);
    await get(`/companies/${acme.id}`, other).expect(404);
    await get(`/contacts/${person.id}`, other).expect(404);
    await send('patch', `/contacts/${person.id}`, { name: 'Taken' }, other).expect(404);
    await post(`/contacts/${person.id}/erase`, {}, other).expect(404);
    await post('/contacts', { name: 'Spy', company: acme.id }, other).expect(404);
    expect((await get('/companies?q=Private', other)).body.total).toBe(0);
    await get(`/search/sys-id/${acme.id}`, other).expect(404);
  });

  it('follows the columns and rules an admin adds', async () => {
    await post('/tables/companies/fields', { label: 'Tier', type: 'choice', options: ['Gold', 'Silver'] }, admin).expect(201);
    const { body: tables } = await get('/tables').expect(200);
    const key = tables.companies.fields.find((f: { label: string }) => f.label === 'Tier').key;
    const made = await company(`Tiered ${run}`, { custom: { [key]: 'Gold' } });
    expect(made.custom[key]).toBe('Gold');
    await send('patch', `/companies/${made.number}`, { custom: { [key]: 'Bronze' } }).expect(400);
  });

  it('is found by search, by number, name, email and Sys ID', async () => {
    const at = await company(`Findable ${run}`);
    const person = await contact(`Finda Person ${run}`, { email: `finda-${run}@example.com`, company: at.number });
    expect((await get(`/search?q=${at.number.toLowerCase()}`)).body.exact).toMatchObject({ url: `/crm/companies/${at.number}` });
    expect((await get(`/search/sys-id/${person.id}`)).body).toMatchObject({ url: `/crm/contacts/${person.id}`, detail: `Findable ${run}` });
    const { body } = await get(`/search?q=finda-${run}`).expect(200);
    expect(body.groups.find((g: { type: string }) => g.type === 'contacts').items[0].id).toBe(person.id);
  });

  it('imports companies and contacts, and takes back what it exports', async () => {
    // The child comes before the company it's part of.
    const companies = `Company name,Website,Domain,Parent company\nChild ${run},child-${run}.com,child-${run}.com,Parent ${run}\nParent ${run},,,\nOrphan ${run},,,Nobody ${run}\n`;
    const { body: plan } = await post('/import/companies', { format: 'csv', content: companies }).expect(200);
    expect(plan.counts).toMatchObject({ created: 2, failed: 1 });
    await post('/import/companies', { format: 'csv', content: companies, dryRun: false, skipErrors: true }).expect(200);
    const { body: child } = await get(`/companies?q=${encodeURIComponent(`Child ${run}`)}`).expect(200);
    // A parent whose own row fails leaves the company in, and says so.
    const lone = `Name,Status,Part of\nLone ${run},,Broken ${run}\nBroken ${run},nonsense,\n`;
    const { body: partly } = await post('/import/companies', { format: 'csv', content: lone, dryRun: false, skipErrors: true }).expect(200);
    expect(partly.counts).toMatchObject({ created: 1, failed: 1 });
    expect(partly.rows[0].message).toMatch(/isn’t set/);
    expect(child.items[0]).toMatchObject({ parentName: `Parent ${run}`, domains: [`child-${run}.com`] });

    const people = `First name,Last name,Email,Company,Don't email\nAsha,Nair,asha-${run}@child-${run}.com,child ${run},yes\nNo,Company,,Missing ${run},\n`;
    const { body: first } = await post('/import/contacts', { format: 'csv', content: people, dryRun: false, skipErrors: true }).expect(200);
    expect(first.counts).toMatchObject({ created: 1, failed: 1 });
    const { body: found } = await get(`/contacts?q=asha-${run}`).expect(200);
    expect(found.items[0]).toMatchObject({ name: 'Asha Nair', noEmail: true, company: { name: `Child ${run}` } });
    // Matched by email the second time.
    const again = await post('/import/contacts', { format: 'csv', content: people.replace('Nair', 'Menon'), dryRun: false, skipErrors: true }).expect(200);
    expect(again.body.counts).toMatchObject({ created: 0, updated: 1 });

    for (const table of ['companies', 'contacts'])
      for (const format of ['csv', 'xml']) {
        const content = (await get(`/export/${table}?format=${format}&q=${run}`).buffer(true).parse(binary).expect(200)).body.toString('utf8');
        const { body: back } = await post(`/import/${table}`, { format, content, match: 'sys_id' }).expect(200);
        expect(back.counts).toMatchObject({ created: 0, updated: 0, failed: 0 });
        expect(back.counts.unchanged).toBeGreaterThan(0);
      }

    // Two with one name can't be told apart.
    await company(`Twin ${run}`);
    await company(`Twin ${run}`);
    const twin = await post('/import/companies', { format: 'csv', content: `Name\nTwin ${run}\n` }).expect(200);
    expect(twin.body.rows[0]).toMatchObject({ action: 'error', message: expect.stringMatching(/2 companies/) });
  });

  it('erases a contact for good, for admins only', async () => {
    const secret = `forget-${run}`;
    const person = await contact(`Meera ${secret}`, { email: `${secret}@example.com`, phone: '+91 99999 00000', notes: secret });
    await send('patch', `/contacts/${person.id}`, { notes: `${secret} again`, phone: '1' }).expect(200);
    await post(`/contacts/${person.id}/erase`).expect(403);
    const { body: gone } = await post(`/contacts/${person.id}/erase`, {}, admin).expect(200);
    expect(gone).toMatchObject({ email: null, phone: '', notes: '', active: false, canEdit: false, canErase: false });
    expect(JSON.stringify([gone, (await get(`/contacts/${person.id}/activity`)).body])).not.toContain(secret);
    await post(`/contacts/${person.id}/erase`, {}, admin).expect(409);
    await send('patch', `/contacts/${person.id}`, { name: 'Back' }).expect(409);
    // Nowhere in the database either.
    const db = app.get<Db>(getDrizzleToken());
    const { rows } = await db.execute<{ n: number }>(
      sql`select (select count(*) from audit_log a where a::text like ${`%${secret}%`})::int + (select count(*) from contacts c where c::text like ${`%${secret}%`})::int + (select count(*) from data_imports d where d::text like ${`%${secret}%`})::int as n`,
    );
    expect(rows[0].n).toBe(0);
  });

  it('masks customers in a test clone', async () => {
    const name = `Clone Person ${run}`;
    const parent = await company(`Clone Parent ${run}`);
    const at = await company(`Clone Co ${run}`, { parent: parent.number, description: `Ask for ${name}` });
    await contact(name, { email: `clone-${run}@example.com`, phone: '555-0100', company: at.number });
    const file = (await get('/clones/export?mode=test&maskText=false', admin).buffer(true).parse(binary).expect(200)).body as Buffer;
    const email = `clone-admin-${run}@example.com`;
    let req = http().post('/api/clones/restore').set('Cookie', admin).attach('file', file, 'workspace.flowdesk-clone');
    for (const [k, v] of Object.entries({ name: `Crm copy ${run}`, trust: 'true', adminName: 'Copy Admin', adminEmail: email, adminPassword: 'copy-password-123' })) req = req.field(k, v);
    await req.expect(201);
    const copy = await signIn(app, email, 'copy-password-123');
    const { body: same } = await get(`/companies/${at.number}`, copy).expect(200);
    expect(same).toMatchObject({ name: `Clone Co ${run}`, parent: { number: parent.number }, description: expect.stringMatching(/^Ask for Contact \d+$/) });
    expect(same.id).not.toBe(at.id);
    const { body: people } = await get(`/contacts?company=${at.number}`, copy).expect(200);
    expect(people.items[0]).toMatchObject({ name: expect.stringMatching(/^Contact \d+$/), phone: '', email: expect.stringMatching(/@example\.invalid$/) });
    expect((await get(`/contacts?q=clone-${run}`, copy)).body.total).toBe(0);
  });

  it('hides everything again when turned off, and keeps it', async () => {
    const before = (await get('/companies')).body.total;
    await send('patch', '/organisation', { crmEnabled: false }, admin).expect(200);
    await get('/companies').expect(403);
    await post('/import/companies', { format: 'csv', content: 'Name\nX Co\n' }).expect(403);
    expect((await get(`/search?q=${run}`)).body.groups.map((g: { type: string }) => g.type)).not.toContain('companies');
    await send('patch', '/organisation', { crmEnabled: true }, admin).expect(200);
    expect((await get('/companies')).body.total).toBe(before);
  });
});
