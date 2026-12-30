import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { MailboxClient, type MailboxSettings, type OpenMailbox } from '../src/inbound-mail/mailbox.client.js';
import { createApp, createUser, signIn, type TestUser, signUp } from './helpers.js';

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

class FakeMailbox extends MailboxClient {
  messages: { uid: number; receivedAt: Date; source: Buffer; seen: boolean }[] = [];
  override async open<T>(_: MailboxSettings, work: (box: OpenMailbox) => Promise<T>) {
    const { messages } = this;
    return work({
      uidValidity: '1',
      uidNext: messages.length + 1,
      async *after(uid, limit) {
        yield* messages.filter((m) => m.uid > uid).slice(0, limit);
      },
      seen: async () => {},
    });
  }
}

interface Entry {
  action: string;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  actor: { id: string } | null;
}

// Workspaces of its own, like the CRM's: the switch is a workspace's.
describe('Customers on tickets, assets, SLAs and time (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let target: string;
  let agent: TestUser;
  let requester: TestUser;
  let acme: { id: string; number: string; name: string };
  let globex: { id: string; number: string; name: string };
  let ravi: { id: string; name: string };
  const box = new FakeMailbox();
  const run = randomUUID().slice(0, 8);
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'put', path: string, body: object = {}, cookie = agent.cookie) => http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const post = (path: string, body: object = {}, cookie = agent.cookie) => send('post', path, body, cookie);
  const get = (path: string, cookie = agent.cookie) => http().get(`/api${path}`).set('Cookie', cookie);
  const file = async (path: string, cookie = admin) => (await get(path, cookie).buffer(true).parse(binary).expect(200)).body as Buffer;
  const workspace = async (who: string) =>
    cookieOf(
      await signUp(app, {
          organisation: { name: `${who} ${run}`, kind: 'company' },
          admin: { name: `${who} Admin`, email: `${who.toLowerCase()}-${run}@example.com`, password: 'crm-password-123' },
          timeZone: 'Asia/Kolkata',
        }),
    );
  const made = async (path: string, body: object, cookie?: string) => (await post(path, body, cookie).expect(201)).body;
  const raise = (body: object = {}, cookie = agent.cookie) => made('/tickets', { type: 'incident', title: 'Printer is jammed', priority: 'P2', ...body }, cookie);
  const ticket = async (number: string, cookie?: string) => (await get(`/tickets/${number}`, cookie).expect(200)).body;
  const history = async (number: string, cookie?: string) => (await get(`/tickets/${number}/activity`, cookie).expect(200)).body as Entry[];
  const minutes = async (number: string) => {
    const { rows } = await app
      .get<Db>(getDrizzleToken())
      .execute<{ m: number }>(sql`select target_minutes as m from ticket_slas s join tickets t on t.id = s.ticket_id where t.number = ${number} and t.org_id = (select org_id from companies where id = ${acme.id}) and s.kind = 'resolution'`);
    return rows.map((r) => r.m);
  };
  const definition = (body: object = {}) => ({ name: `Def ${randomUUID().slice(0, 6)}`, ticketType: null, priority: 'P2', responseMinutes: 7, resolutionMinutes: 77, calendarId: null, warnAtPercent: 80, ...body });
  const receive = async (from: string) => {
    box.messages.push({
      uid: box.messages.length + 1,
      receivedAt: new Date(),
      source: Buffer.from(['Authentication-Results: mx.example.com; dmarc=pass', `Message-ID: <${randomUUID()}@x>`, `From: Someone <${from}>`, `To: help@example.com`, 'Subject: Mail is down', 'Content-Type: text/plain', '', 'Nothing arrives.'].join('\r\n')),
      seen: false,
    });
    const { body } = await post('/inbound-mail/check', {}, admin).expect(200);
    expect(body.mailbox.lastError).toBeNull();
    return body.emails[0].ticket.number as string;
  };

  beforeAll(async () => {
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    app = await createApp(undefined, (b) => b.overrideProvider(MailboxClient).useValue(box));
    [admin, target] = [await workspace('Cust'), await workspace('Target')];
    [agent, requester] = await Promise.all([createUser(app, admin, ['agent']), createUser(app, admin)]);
    for (const cookie of [admin, target]) await send('patch', '/organisation', { crmEnabled: true }, cookie).expect(200);
    acme = await made('/companies', { name: `Acme ${run}`, domains: [`acme-${run}.com`] });
    globex = await made('/companies', { name: `Globex ${run}` });
    ravi = await made('/contacts', { name: `Ravi ${run}`, email: `ravi-${run}@partner.example`, company: acme.number });
  });
  afterAll(() => app?.close());

  it('puts a customer on a ticket, and changes it', async () => {
    const t = await raise({ contactId: ravi.id });
    expect(await ticket(t.number)).toMatchObject({ company: { number: acme.number }, contact: { id: ravi.id }, editable: { company: true, contact: true } });
    expect(await ticket(t.number)).not.toHaveProperty('companyId');
    // Someone who works elsewhere can't be named, and moving the ticket lets go of the contact.
    await raise({ company: globex.number });
    await post('/tickets', { type: 'incident', title: 'Wrong pair', company: globex.number, contactId: ravi.id }).expect(400);
    await post('/tickets', { type: 'incident', title: 'No such company', company: 'ACC9999999' }).expect(400);
    await send('patch', `/tickets/${t.number}`, { company: globex.number }).expect(200);
    expect(await ticket(t.number)).toMatchObject({ company: { number: globex.number }, contact: null });
    await send('patch', `/tickets/${t.number}`, { company: null }).expect(200);
    expect(await ticket(t.number)).toMatchObject({ company: null });

    const log = await history(t.number);
    expect(log.find((e) => e.action === 'customer_set')).toMatchObject({ actor: { id: agent.id }, changes: { company: { to: acme.name }, contact: { to: ravi.name } } });
    expect(log.filter((e) => e.action === 'updated').map((e) => e.changes)).toEqual([
      { company: { from: acme.name, to: globex.name }, contact: { from: ravi.name, to: null } },
      { company: { from: globex.name, to: null } },
    ]);
    // Staff's own tickets are internal.
    expect(await ticket((await raise()).number)).toMatchObject({ company: null, contact: null });
  });

  it('lists, sorts and filters by customer', async () => {
    const t = await raise({ contactId: ravi.id, title: `Listed ${run}` });
    const numbers = async (q: string) => ((await get(`/tickets?${q}`).expect(200)).body.items as { number: string }[]).map((i) => i.number);
    for (const q of [`company=${acme.number}`, `contact=${ravi.id}`, `filter=${encodeURIComponent(`companyLIKEacme ${run}`)}`, `filter=${encodeURIComponent(`contactLIKEravi ${run}`)}`]) {
      const found = await numbers(q);
      expect(found).toContain(t.number);
      expect(await numbers(`${q}&sort=company&dir=desc`)).toHaveLength(found.length);
    }
    expect(await numbers(`company=${globex.number}`)).not.toContain(t.number);
    const { body } = await get(`/tickets?company=${acme.number}`);
    expect(body.items.find((i: { number: string }) => i.number === t.number)).toMatchObject({ companyName: acme.name, contactName: ravi.name });
  });

  it('works the customer out for a requester, who isn’t told', async () => {
    await made('/contacts', { name: `Linked ${run}`, userId: requester.id, company: globex.number });
    const t = await raise({}, requester.cookie);
    expect(await ticket(t.number)).toMatchObject({ company: { number: globex.number }, contact: { name: `Linked ${run}` } });
    expect((await history(t.number)).find((e) => e.action === 'customer_set')).toMatchObject({ actor: null });
    await send('patch', `/tickets/${t.number}`, { company: acme.number }).expect(200);

    const mine = await ticket(t.number, requester.cookie);
    expect(mine).toMatchObject({ company: null, contact: null, editable: { company: false, contact: false } });
    const { body: list } = await get('/tickets', requester.cookie).expect(200);
    const log = await history(t.number, requester.cookie);
    for (const seen of [mine, list, log]) {
      expect(JSON.stringify(seen)).not.toContain(globex.name);
      expect(JSON.stringify(seen)).not.toContain(acme.name);
    }
    expect(log.map((e) => e.action)).not.toContain('customer_set');
    for (const q of [`company=${acme.number}`, `contact=${ravi.id}`]) await get(`/tickets?${q}`, requester.cookie).expect(403);
    for (const q of [`filter=${encodeURIComponent('companyLIKEa')}`, 'sort=company']) {
      const res = await get(`/tickets?${q}`, requester.cookie);
      expect(JSON.stringify(res.body)).not.toContain('companyName');
    }
    await post('/tickets', { type: 'incident', title: 'As someone else', company: acme.number }, requester.cookie).expect(403);
    await send('patch', `/tickets/${t.number}`, { company: null }, requester.cookie).expect(403);
  });

  it('opens an email from a known customer under their company, with its SLA', async () => {
    const sla = await made('/sla-definitions', definition({ companies: [acme.number], priority: 'P3' }), admin);
    await send('put', '/inbound-mail', { enabled: true, address: `help-${run}@example.com`, host: 'imap.example.com', port: 993, security: 'tls', username: 'u', password: 'p', folder: 'INBOX', unknownSenders: 'create', authServer: 'mx.example.com' }, admin).expect(200);
    // By the contact's own address, though its domain isn't the company's.
    const byContact = await receive(`ravi-${run}@partner.example`);
    expect(await ticket(byContact)).toMatchObject({ company: { number: acme.number }, contact: { id: ravi.id } });
    expect(await minutes(byContact)).toEqual([77]);
    // By the company's domain.
    const byDomain = await receive(`new-${run}@acme-${run}.com`);
    expect(await ticket(byDomain)).toMatchObject({ company: { number: acme.number }, contact: null });
    expect(await minutes(byDomain)).toEqual([77]);
    // A stranger, and a domain two companies share, are nobody's.
    expect(await ticket(await receive(`x-${run}@gmail.com`))).toMatchObject({ company: null });
    for (const name of ['One', 'Two']) await made('/companies', { name: `${name} ${run}`, domains: [`shared-${run}.com`] });
    const shared = await receive(`x@shared-${run}.com`);
    expect(await ticket(shared)).toMatchObject({ company: null });
    expect(await minutes(shared)).not.toEqual([77]);
    await send('patch', `/sla-definitions/${sla.id}`, { active: false }, admin).expect(200);
  });

  it('gives a company its own SLA, over the one for everyone', async () => {
    const own = await made('/sla-definitions', definition({ companies: [acme.number] }), admin);
    expect(own).toMatchObject({ forCompanies: 1, companies: [{ number: acme.number }] });
    // Two for one company, and two for everyone, can't both be active.
    await post('/sla-definitions', definition({ companies: [globex.number, acme.number] }), admin).expect(409);
    await made('/sla-definitions', definition({ companies: [globex.number], resolutionMinutes: 88 }), admin);
    const everyone = (await get('/sla-definitions', admin).expect(200)).body.find((d: { priority: string; active: boolean; forCompanies: number; ticketType: unknown }) => d.priority === 'P2' && d.active && !d.forCompanies);
    if (everyone) await post('/sla-definitions', definition({ ticketType: everyone.ticketType }), admin).expect(409);

    const t = await raise({ company: acme.number });
    expect(await minutes(t.number)).toEqual([77]);
    await send('patch', `/tickets/${t.number}`, { company: globex.number }).expect(200);
    expect(await minutes(t.number)).toEqual([88]);
    // Nobody's ticket is on neither.
    const [general] = await minutes((await raise()).number);
    expect([77, 88]).not.toContain(general);
    await send('patch', `/tickets/${t.number}`, { company: null }).expect(200);
    if (general) expect(await minutes(t.number)).toEqual([general]);
  });

  it('puts assets under a company', async () => {
    const { body: classes } = await get('/asset-classes', admin).expect(200);
    const asset = await made('/assets', { name: `Router ${run}`, classId: classes[0].id, company: acme.number }, admin);
    expect(asset).toMatchObject({ company: { number: acme.number } });
    const { body } = await get(`/assets?company=${acme.number}&sort=company`, admin).expect(200);
    expect(body.items).toEqual([expect.objectContaining({ tag: asset.tag, companyName: acme.name })]);
    expect((await get(`/assets?filter=${encodeURIComponent(`companyLIKEglobex ${run}`)}`, admin).expect(200)).body.total).toBe(0);
    const { body: moved } = await send('patch', `/assets/${asset.tag}`, { company: globex.number }, admin).expect(200);
    expect(moved.company.number).toBe(globex.number);
    const { body: log } = await get(`/assets/${asset.tag}/activity`, admin).expect(200);
    expect(JSON.stringify(log)).toContain(acme.name);
    expect((await file(`/export/assets?format=csv&company=${globex.number}`)).toString()).toContain(globex.name);
  });

  it('totals time by customer', async () => {
    const own = await made('/companies', { name: `Timed ${run}` });
    const [a, b] = [await raise({ company: own.number }), await raise()];
    for (const [t, body] of [
      [a, { minutes: 30, billable: true }],
      [a, { minutes: 15, billable: false }],
      [b, { minutes: 5 }],
    ] as const)
      await post(`/time/records/${t.number}`, body).expect(201);
    const { body: by } = await get('/time/report?by=company').expect(200);
    expect(by.rows.find((r: { id: string }) => r.id === own.id)).toMatchObject({ label: own.name, minutes: 45, billable: 30, tickets: 1 });
    expect(by.rows.find((r: { id: string | null }) => r.id === null).minutes).toBeGreaterThanOrEqual(5);
    const { body: one } = await get(`/time/report?by=ticket&company=${own.number}`).expect(200);
    expect(one).toMatchObject({ total: { minutes: 45, billable: 30 }, rows: [{ label: a.number }] });
    expect((await file(`/export/time?format=csv&by=company&company=${own.number}`, agent.cookie)).toString()).toContain(own.name);
    expect((await file(`/export/time?format=csv&company=${own.number}`, agent.cookie)).toString()).toContain(own.name);
  });

  it('imports and exports the customer of a ticket', async () => {
    const content = `Title,Type,Requester,Company,Contact\nFrom file ${run},incident,${requester.email},${acme.name},ravi-${run}@partner.example\nBad ${run},incident,${requester.email},Missing ${run},\n`;
    const { body } = await post('/import/incidents', { format: 'csv', content, dryRun: false, skipErrors: true }, admin).expect(200);
    expect(body.counts).toMatchObject({ created: 1, failed: 1 });
    const { body: found } = await get(`/tickets?q=${encodeURIComponent(`From file ${run}`)}`).expect(200);
    expect(found.items[0]).toMatchObject({ companyName: acme.name, contactName: ravi.name });
    const csv = (await file(`/export/incidents?format=csv&company=${acme.number}`)).toString();
    expect(csv).toContain(`From file ${run}`);
    expect(csv).toContain(`ravi-${run}@partner.example`);
    const { body: back } = await post('/import/incidents', { format: 'csv', content: csv, match: 'sys_id' }, admin).expect(200);
    expect(back.counts).toMatchObject({ created: 0, updated: 0, failed: 0 });
  });

  it('carries SLA companies in config sets and clones', async () => {
    const set = await made('/config-sets', { name: `SLA ${run}` }, admin);
    const sla = await made('/sla-definitions', definition({ name: `Carried ${run}`, priority: 'P1', ticketType: 'incident', companies: [globex.number] }), admin);
    await send('patch', `/config-sets/${set.id}`, { state: 'complete' }, admin).expect(200);
    const exported = JSON.parse((await file(`/config-sets/${set.id}/export`)).toString());
    exported.set.instance = randomUUID();
    delete exported.signature;
    const sent = await post('/config-sets/retrieve', { content: JSON.stringify(exported), trust: true }, target);
    expect(sent.status).toBeLessThan(300);
    const at = `/config-sets/${sent.body.id}`;
    // The other workspace has no such company yet.
    const { body: missing } = await get(`${at}/preview`, target).expect(200);
    expect(JSON.stringify(missing)).toContain(globex.name);
    expect(missing.ready).toBe(false);
    const there = await made('/companies', { name: globex.name }, target);
    expect((await get(`${at}/preview`, target).expect(200)).body.ready).toBe(true);
    const done = await post(`${at}/commit`, {}, target);
    expect(done.status, JSON.stringify(done.body)).toBeLessThan(300);
    const { body: defs } = await get('/sla-definitions', target).expect(200);
    expect(defs.find((d: { name: string }) => d.name === `Carried ${run}`)).toMatchObject({ companies: [{ number: there.number }] });

    const email = `cust-copy-${run}@example.com`;
    let req = http().post('/api/clones/restore').set('Cookie', admin).attach('file', await file('/clones/export?mode=test&maskText=true'), 'workspace.flowdesk-clone');
    for (const [k, v] of Object.entries({ name: `Cust copy ${run}`, trust: 'true', adminName: 'Copy Admin', adminEmail: email, adminPassword: 'copy-password-123' })) req = req.field(k, v);
    const restored = await req;
    expect(restored.status, JSON.stringify(restored.body)).toBe(201);
    const copy = await signIn(app, email, 'copy-password-123');
    const { body: copied } = await get('/sla-definitions', copy).expect(200);
    const same = copied.find((d: { name: string }) => d.name === sla.name);
    expect(same.companies).toEqual([expect.objectContaining({ number: globex.number })]);
    expect(same.companies[0].id).not.toBe(globex.id);
    const { body: theirs } = await get(`/tickets?company=${acme.number}`, copy).expect(200);
    expect(theirs.total).toBeGreaterThan(0);
    // The masked copy names no customer, in a ticket's history either.
    const logs = await Promise.all(theirs.items.map((i: { number: string }) => history(i.number, copy)));
    expect(JSON.stringify(logs)).toContain('(masked)');
    expect(JSON.stringify([theirs, logs, copied])).not.toMatch(new RegExp(`(Acme|Globex|Ravi) ${run}`));
  });

  it('leaves no name in a ticket’s history when a contact is erased', async () => {
    const name = `Forget me ${run}`;
    const person = await made('/contacts', { name, company: acme.number });
    const t = await raise({ contactId: person.id });
    expect(JSON.stringify(await history(t.number))).toContain(name);
    await post(`/contacts/${person.id}/erase`, {}, admin).expect(200);
    expect(JSON.stringify([await ticket(t.number), await history(t.number)])).not.toContain(name);
    const { rows } = await app.get<Db>(getDrizzleToken()).execute<{ n: number }>(sql`select count(*)::int as n from audit_log a where a::text like ${`%${name}%`}`);
    expect(rows[0].n).toBe(0);
  });

  it('goes back to plain tickets when the CRM is off', async () => {
    const t = await raise({ company: acme.number });
    await send('patch', '/organisation', { crmEnabled: false }, admin).expect(200);
    expect(await ticket(t.number)).toMatchObject({ company: null, contact: null, editable: { company: false } });
    expect(JSON.stringify(await history(t.number))).not.toContain(acme.name);
    await get(`/tickets?company=${acme.number}`).expect(403);
    await get('/time/report?by=company').expect(403);
    await post('/tickets', { type: 'incident', title: 'With a company', company: acme.number }).expect(403);
    const plain = await raise({}, requester.cookie);
    expect(await minutes(plain.number)).not.toEqual([88]);
    // A company's definition waits too, and says it's for someone.
    const { body: defs } = await get('/sla-definitions', admin).expect(200);
    expect(defs.find((d: { name: string }) => d.name === `Carried ${run}`)).toMatchObject({ forCompanies: 1, companies: [] });
    await send('patch', '/organisation', { crmEnabled: true }, admin).expect(200);
    expect(await ticket(t.number)).toMatchObject({ company: { number: acme.number } });
  });
});
