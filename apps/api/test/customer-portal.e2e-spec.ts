import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { MailboxClient, type MailboxSettings, type OpenMailbox } from '../src/inbound-mail/mailbox.client.js';
import { createApp, createUser, deliverEmails, mailbox, type TestUser, signInFirst, signUp } from './helpers.js';

/** Everything a customer may call. A new endpoint is refused until someone adds it here on purpose. */
const OPEN = [
  'GET /api/me',
  'POST /api/me/password',
  'GET /api/organisation',
  'GET /api/organisation/logo',
  'GET /api/kb/articles',
  'GET /api/kb/articles/:slug',
  'GET /api/catalog-items',
  'GET /api/crm-portal',
  'POST /api/crm-portal/requests',
  'GET /api/status',
  'GET /api/status/notices/active',
  'GET /api/status/notices/past',
  'GET /api/status/notices/:id',
  'PUT /api/status/services/:id/subscription',
  'DELETE /api/status/services/:id/subscription',
  'POST /api/tickets',
  'GET /api/tickets',
  'GET /api/tickets/:ref',
  'POST /api/tickets/:ref/transitions',
  'POST /api/tickets/:ref/cancel',
  'GET /api/tickets/:ref/comments',
  'POST /api/tickets/:ref/comments',
  'GET /api/tickets/:ref/attachments/:id',
].sort();
/** What a sign-in makes no difference to: open to anyone, or opened by a token of its own (approval links, MCP). */
const PUBLIC = ['/api', '/api/health', '/api/auth/sign-in', '/api/auth/sign-out', '/api/auth/two-step', '/api/auth/forgot-password', '/api/auth/reset-password', '/api/signup', '/api/signup/confirm', '/api/approval-links/:token', '/api/leave-links/:token', '/api/mcp', '/api/pull', '/api/pull/', '/api/pull/config-sets', '/api/pull/config-sets/:id', '/api/pull/clone'];

class FakeMailbox extends MailboxClient {
  messages: { uid: number; receivedAt: Date; source: Buffer }[] = [];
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

interface Person {
  id: string;
  accountId: string;
  email: string;
  cookie: string;
}

/** Written from outside: a customer signed in to the portal, trying to see what isn't theirs. */
describe('The customer portal (e2e)', () => {
  let app: INestApplication<App>;
  let db: Db;
  let admin: string;
  let agent: TestUser;
  let colleague: TestUser;
  let acme: { id: string; number: string };
  let globex: { id: string; number: string };
  let ana: Person; // Acme, sees the whole company
  let ben: Person; // Acme, sees only their own
  let gil: Person; // Globex, sees the whole company
  const box = new FakeMailbox();
  const run = randomUUID().slice(0, 8);
  const SECRET = `Secret${run}`;
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'put' | 'delete', path: string, body: object = {}, cookie = admin) => http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie = admin) => http().get(`/api${path}`).set('Cookie', cookie);
  const made = async (path: string, body: object, cookie = admin) => (await send('post', path, body, cookie).expect(201)).body;
  const seen = async (path: string, cookie: string) => (await get(path, cookie).expect(200)).body;
  const email = (name: string) => `${name}-${run}@partner.example`;

  const customer = async (name: string, company: string | null, companyTickets: boolean): Promise<Person> => {
    const contact = await made('/contacts', { name: `${name} ${run}`, email: email(name.toLowerCase()), company });
    const { body } = await send('put', `/contacts/${contact.id}/portal`, { companyTickets }).expect(200);
    expect(body.contact.portal).toEqual({ companyTickets });
    const cookie = await signInFirst(app, contact.email, body.temporaryPassword);
    return { id: contact.id, accountId: body.contact.account.id, email: contact.email, cookie };
  };
  const raise = (title: string, cookie: string) => made('/tickets', { type: 'incident', title, description: 'It stopped.' }, cookie);
  const numbers = async (cookie: string, query = '') => ((await seen(`/tickets?pageSize=100${query}`, cookie)).items as { number: string }[]).map((t) => t.number).sort();
  const receive = async (from: string) => {
    box.messages.push({
      uid: box.messages.length + 1,
      receivedAt: new Date(),
      source: Buffer.from(['Authentication-Results: mx.example.com; dmarc=pass', `Message-ID: <${randomUUID()}@x>`, `From: Someone <${from}>`, 'To: help@example.com', 'Subject: Mail is down', 'Content-Type: text/plain', '', 'Nothing arrives.'].join('\r\n')),
    });
    const { body } = await send('post', '/inbound-mail/check').expect(200);
    return body.emails[0] as { outcome: string; ticket: { number: string } | null };
  };

  beforeAll(async () => {
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    app = await createApp(undefined, (b) => b.overrideProvider(MailboxClient).useValue(box));
    db = app.get<Db>(getDrizzleToken());
    const res = await signUp(app, { organisation: { name: `Portal ${run}`, kind: 'company' }, admin: { name: 'Portal Admin', email: `portal-${run}@example.com`, password: 'crm-password-123' }, timeZone: 'Asia/Kolkata' });
    admin = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
    await send('patch', '/organisation', { crmEnabled: true }).expect(200);
    [agent, colleague] = await Promise.all([createUser(app, admin, ['agent']), createUser(app, admin)]);
    acme = await made('/companies', { name: `Acme ${run}`, domains: [`acme-${run}.com`] });
    globex = await made('/companies', { name: `Globex ${run}` });
    ana = await customer('Ana', acme.number, true);
    ben = await customer('Ben', acme.number, false);
    gil = await customer('Gil', globex.number, true);
  });
  afterAll(() => app?.close());

  it('refuses customers every endpoint that wasn’t opened to them', async () => {
    const { stack } = (app.getHttpAdapter().getInstance() as { router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] } }).router;
    const routes = stack.flatMap(({ route }) =>
      route ? Object.keys(route.methods).filter((m) => ['get', 'post', 'put', 'patch', 'delete', '_all'].includes(m)).map((m) => ({ method: m.toUpperCase(), path: route.path, name: `${m.toUpperCase()} ${route.path}` })) : [],
    );
    expect(routes.length).toBeGreaterThan(150);
    const answered: string[] = [];
    for (const r of routes) {
      if (OPEN.includes(r.name) || PUBLIC.includes(r.path)) continue;
      const url = r.path.replace(/\/?[:*]\w+/g, (p) => `/${p.includes('ref') ? 'INC0001001' : randomUUID()}`);
      const method = (r.method === '_ALL' ? 'post' : r.method.toLowerCase()) as 'get' | 'post' | 'put' | 'patch' | 'delete';
      const { status } = await http()[method](url).set('Cookie', ana.cookie).send({});
      // Asks for a second step first, which a customer can't have.
      if (status === 401 && ['/api/me/two-step/recovery-codes', '/api/me/two-step/off'].includes(r.path)) continue;
      if (status !== 403) answered.push(`${r.name} → ${status}`);
    }
    expect(answered).toEqual([]);
    // And everything in the list exists, so it can't grow stale.
    expect(OPEN.filter((o) => !routes.some((r) => r.name === o))).toEqual([]);
  });

  it('shows customers their own tickets, their company’s when allowed, and nobody else’s', async () => {
    const [byAna, byBen, byGil, byColleague] = await Promise.all([raise('Ana’s', ana.cookie), raise('Ben’s', ben.cookie), raise('Gil’s', gil.cookie), raise('Internal', colleague.cookie)]);
    // The desk's own work about Acme is not something Acme asked for.
    const about = await made('/tickets', { type: 'incident', title: 'Acme are late paying', company: acme.number }, agent.cookie);
    expect(about.company.number).toBe(acme.number);

    expect(await numbers(ana.cookie)).toEqual([byAna.number, byBen.number].sort());
    expect(await numbers(ben.cookie)).toEqual([byBen.number]);
    expect(await numbers(gil.cookie)).toEqual([byGil.number]);
    for (const [who, refs] of [
      [ana, [byGil, byColleague, about]],
      [ben, [byAna, byGil, byColleague, about]],
      [gil, [byAna, byBen, byColleague, about]],
    ] as const)
      for (const t of refs)
        for (const ref of [t.id, t.number]) {
          await get(`/tickets/${ref}`, who.cookie).expect(404);
          await get(`/tickets/${ref}/comments`, who.cookie).expect(404);
          await send('post', `/tickets/${ref}/comments`, { body: 'Hello?' }, who.cookie).expect(404);
          await send('post', `/tickets/${ref}/transitions`, { to: 'closed' }, who.cookie).expect(404);
        }

    // A colleague's ticket is to read: not to answer on, close or reopen.
    const theirs = await seen(`/tickets/${byBen.number}`, ana.cookie);
    expect(theirs).toMatchObject({ title: 'Ben’s', canComment: false, canCancel: false, allowedTransitions: [] });
    await send('post', `/tickets/${theirs.number}/cancel`, {}, ana.cookie).expect(403);
    const mine = await raise('Never mind', ana.cookie);
    expect((await send('post', `/tickets/${mine.number}/cancel`, { reason: 'Found it' }, ana.cookie).expect(200)).body).toMatchObject({ status: 'closed', resolutionNote: 'Cancelled by the requester: Found it' });
    await send('post', `/tickets/${byBen.number}/comments`, { body: 'Me too' }, ana.cookie).expect(403);
    await send('post', `/tickets/${byBen.number}/transitions`, { to: 'closed' }, ana.cookie).expect(403);

    // Taken back, it's gone on the next request.
    await send('put', `/contacts/${ana.id}/portal`, { companyTickets: false }).expect(200);
    await get(`/tickets/${byBen.number}`, ana.cookie).expect(404);
    await send('put', `/contacts/${ana.id}/portal`, { companyTickets: true }).expect(200);
    await get(`/tickets/${byBen.number}`, ana.cookie).expect(200);
  });

  it('keeps the desk’s side of a ticket from its customer', async () => {
    const groups = await seen('/groups', admin);
    await send('patch', `/groups/${groups[0].id}`, { name: `${SECRET} queue` }).expect(200);
    await send('put', `/groups/${groups[0].id}/members/${agent.id}`).expect(204);
    await made('/tables/incidents/fields', { label: `${SECRET} column`, type: 'text' });
    const t = await raise('Slow network', ana.cookie);
    await send('patch', `/tickets/${t.number}`, { assignedGroupId: groups[0].id, assigneeId: agent.id, priority: 'P1' }, agent.cookie).expect(200);
    await send('post', `/tickets/${t.number}/comments`, { body: `${SECRET} note`, internal: true }, agent.cookie).expect(201);
    await send('post', `/tickets/${t.number}/comments`, { body: 'We’re on it' }, agent.cookie).expect(201);
    await send('post', `/tickets/${t.number}/transitions`, { to: 'in_progress' }, agent.cookie).expect(200);
    await send('post', `/tickets/${t.number}/transitions`, { to: 'on_hold', note: `${SECRET} reason` }, agent.cookie).expect(200);

    const page = await seen(`/tickets/${t.number}`, ana.cookie);
    const list = await seen('/tickets', ana.cookie);
    const comments = await seen(`/tickets/${t.number}/comments`, ana.cookie);
    expect(comments.map((c: { body: string }) => c.body)).toEqual(['We’re on it']);
    for (const answer of [page, list, comments]) expect(JSON.stringify(answer)).not.toContain(SECRET);
    expect(page).toMatchObject({ status: 'on_hold', assignee: null, group: null, slas: [], custom: {}, company: null });
    for (const key of ['priority', 'onHoldReason', 'firstRespondedAt', 'createdBy']) expect(page).not.toHaveProperty(key);
    expect(page.requester).not.toHaveProperty('email');
    expect(Object.keys(list.items[0]).sort()).toEqual(['createdAt', 'id', 'moves', 'number', 'requesterName', 'status', 'title', 'type', 'updatedAt']);

    // Nor can what's hidden be worked out by filtering or sorting on it.
    for (const q of [`assignee=${agent.id}`, `group=${groups[0].id}`, 'priority=P1', 'sla=breached', 'filter=priority%3DP1', 'sort=priority', `requester=${ben.accountId}`, `company=${acme.number}`, `contact=${ana.id}`])
      await get(`/tickets?${q}`, ana.cookie).expect(403);
    // Or written.
    await send('post', `/tickets/${t.number}/comments`, { body: 'x', internal: true }, ana.cookie).expect(403);
    for (const extra of [{ priority: 'P1' }, { requesterId: ben.accountId }, { company: globex.number }, { contactId: gil.id }, { custom: {} }, { categoryId: randomUUID() }])
      await send('post', '/tickets', { type: 'incident', title: 'Trying it on', ...extra }, ana.cookie).expect(403);
  });

  it('shows only the articles and catalog items meant for customers', async () => {
    const body = 'Turn it off, and on again. Then wait a minute.';
    const inside = await made('/kb/articles', { title: `${SECRET} runbook`, body, status: 'published' });
    const draft = await made('/kb/articles', { title: `${SECRET} draft`, body, visibility: 'customers' });
    const open = await made('/kb/articles', { title: `Restarting ${run}`, body, status: 'published', visibility: 'customers' });
    expect(inside.visibility).toBe('internal');
    expect((await seen('/kb/articles?limit=50', ana.cookie)).map((a: { slug: string }) => a.slug)).toEqual([open.slug]);
    expect(await seen(`/kb/articles?q=${SECRET}`, ana.cookie)).toEqual([]);
    const article = await seen(`/kb/articles/${open.slug}`, ana.cookie);
    expect(article).toMatchObject({ title: open.title, category: null, canEdit: false });
    expect(article).not.toHaveProperty('authorName');
    for (const a of [inside, draft]) await get(`/kb/articles/${a.slug}`, ana.cookie).expect(404);
    // People here go on seeing all of them.
    await get(`/kb/articles/${inside.slug}`, colleague.cookie).expect(200);

    const hidden = await made('/catalog-items', { name: `${SECRET} laptop` });
    const shown = await made('/catalog-items', { name: `Extra licence ${run}`, visibility: 'customers', formFields: [{ key: 'seats', label: 'Seats', type: 'number', required: true }] });
    const off = await made('/catalog-items', { name: `Old ${run}`, visibility: 'customers', active: false });
    const items = await seen('/catalog-items', ana.cookie);
    expect(items).toHaveLength(1);
    expect(Object.keys(items[0]).sort()).toEqual(['description', 'formFields', 'id', 'name', 'requiresApproval']);
    await get('/catalog-items?all=true', ana.cookie).expect(403);
    const ask = (catalogItemId: string) => send('post', '/tickets', { type: 'service_request', title: 'Please', catalogItemId, formData: { seats: 3 } }, ana.cookie);
    // One they can't see answers just as one that isn't there.
    const [no, none, gone] = [await ask(hidden.id), await ask(randomUUID()), await ask(off.id)];
    expect(no.status).toBeGreaterThanOrEqual(400);
    expect([no.status, no.body.message]).toEqual([none.status, none.body.message]);
    expect([gone.status, gone.body.message]).toEqual([none.status, none.body.message]);
    expect((await ask(shown.id).expect(201)).body.catalogItem.name).toBe(shown.name);
  });

  it('tells customers only of trouble they’re meant to hear about', async () => {
    const service = (name: string, visibility?: string) => made('/status/services', { name, visibility });
    const inner = await service(`${SECRET} payroll`);
    const portal = await service(`Portal ${run}`, 'customers');
    expect(inner.visibility).toBe('internal');
    const notice = (title: string, services: object[], visibility?: string) => send('post', '/status/notices', { title, message: `${title}: we’re looking`, services, visibility }, agent.cookie);
    const down = (id: string) => ({ serviceId: id, status: 'major_outage' });
    await notice('Nobody would see it', [down(inner.id)], 'customers').expect(400);

    await send('put', `/status/services/${portal.id}/subscription`, {}, ana.cookie).expect(200);
    await send('put', `/status/services/${inner.id}/subscription`, {}, ana.cookie).expect(400);
    const quiet = (await notice(`${SECRET} breach`, [down(portal.id), down(inner.id)]).expect(201)).body;
    let page = await seen('/status', ana.cookie);
    expect(page.services).toEqual([expect.objectContaining({ id: portal.id, status: 'operational', subscribed: true })]);
    expect(page.notices).toEqual([]);
    await get(`/status/notices/${quiet.id}`, ana.cookie).expect(404);
    expect((await seen('/status', colleague.cookie)).services.find((s: { id: string }) => s.id === portal.id).status).toBe('major_outage');

    const incident = await made('/tickets', { type: 'incident', title: `${SECRET} root cause` }, agent.cookie);
    const told = (await send('post', '/status/notices', { title: 'Portal is slow', message: 'Bear with us', services: [{ serviceId: portal.id, status: 'degraded' }, down(inner.id)], visibility: 'customers', incident: incident.number }, agent.cookie).expect(201)).body;
    page = await seen('/status', ana.cookie);
    expect(page.notices).toHaveLength(1);
    expect(page.notices[0]).toMatchObject({ id: told.id, incident: null, canJoin: false });
    expect(page.services[0].status).toBe('degraded');
    await deliverEmails(app);
    const mails = () => mailbox(app).filter({ to: ana.email }).filter((m) => String(m.subject).startsWith('Service status'));
    expect(mails().map((m) => m.subject)).toEqual(['Service status: Portal is slow']);
    expect(JSON.stringify(mails())).not.toContain(SECRET);

    for (const id of [quiet.id, told.id]) await send('post', `/status/notices/${id}/updates`, { message: 'Fixed', resolve: true }, agent.cookie).expect(201);
    expect(await seen('/status/notices/past', ana.cookie)).toMatchObject({ total: 1, items: [{ id: told.id }] });
    expect(JSON.stringify([await seen('/status', ana.cookie), await seen('/status/notices/past', ana.cookie), await seen('/status/notices/active', ana.cookie)])).not.toContain(SECRET);
  });

  it('gives customers no other role, by any way in', async () => {
    const me = await seen('/me', ana.cookie);
    expect(me.roles).toEqual(['customer']);
    expect(me.access.companies).toEqual({ read: false, create: false, write: false });
    expect(me.access.users.read).toBe(false);
    expect(typeof me.companyTickets).toBe('boolean');
    expect(Object.keys(await seen('/organisation', ana.cookie)).sort()).toEqual(['brandName', 'id', 'logoUrl', 'name', 'showFlowdesk']);

    const person = (roles: string[]) => ({ email: `${randomUUID()}@example.com`, name: 'Someone', password: 'test-password-123', roles });
    await send('post', '/users', person(['customer'])).expect(400);
    await send('post', '/users', person(['customer', 'admin'])).expect(400);
    await send('patch', `/users/${colleague.id}`, { roles: ['requester', 'customer'] }).expect(400);
    const { body: dry } = await send('post', '/users/import', { csv: `name,email,roles\nX,x-${run}@example.com,customer`, dryRun: true });
    expect(JSON.stringify(dry)).toContain('Unknown role customer');
    // The database holds to it as well.
    await expect(db.execute(sql`update users set roles = '{customer,admin}' where id = ${ana.accountId}`)).rejects.toThrow();
    // No rule can be written for them, and one for everyone isn't for them.
    await send('post', '/acl-rules', { table: 'companies', operation: 'read', roles: ['customer'], description: 'x' }).expect(400);
    await made('/acl-rules', { table: 'companies', operation: 'read', roles: [], description: 'Everyone reads companies' });
    expect((await seen('/me', ana.cookie)).access.companies.read).toBe(false);
    await get('/companies', ana.cookie).expect(403);

    // Nor do they join the desk by being picked for something.
    const groups = await seen('/groups', admin);
    await send('put', `/groups/${groups[0].id}/members/${ana.accountId}`).expect(400);
    await send('patch', `/companies/${acme.number}`, { ownerId: ana.accountId }).expect(400);
    await send('post', '/activities', { kind: 'task', title: 'Chase', company: acme.number, ownerId: ana.accountId }).expect(400);
  });

  it('lets only whoever manages people open the portal, and never with a colleague’s account', async () => {
    const contact = await made('/contacts', { name: `Cy ${run}`, email: email('cy'), company: acme.number });
    await send('put', `/contacts/${contact.id}/portal`, {}, agent.cookie).expect(403);
    await send('put', `/contacts/${contact.id}/portal`, {}, colleague.cookie).expect(403);
    const staff = await made('/contacts', { name: `Both ${run}`, email: agent.email });
    await send('put', `/contacts/${staff.id}/portal`, {}).expect(409);
    expect((await seen('/users', admin)).find((u: { id: string }) => u.id === agent.id).roles).toEqual(['agent']);
    const elsewhere = await made('/contacts', { name: `Else ${run}`, email: process.env.SEED_ADMIN_EMAIL! });
    await send('put', `/contacts/${elsewhere.id}/portal`, {}).expect(409);
    const nobody = await made('/contacts', { name: `No mail ${run}` });
    await send('put', `/contacts/${nobody.id}/portal`, {}).expect(400);
    await send('put', `/contacts/${staff.id}/portal`, { companyTickets: true }).expect(400);
    // A customer's account isn't handed to another contact from the contact form.
    await send('patch', `/contacts/${contact.id}`, { userId: ana.accountId }).expect(400);
    await send('patch', `/contacts/${ana.id}`, { userId: null }).expect(409);
  });

  it('ends a customer’s sign-in with whatever it rested on', async () => {
    const dee = await customer('Dee', acme.number, true);
    await get('/me', dee.cookie).expect(200);
    await send('patch', `/contacts/${dee.id}`, { active: false }).expect(200);
    await get('/me', dee.cookie).expect(401);
    await send('patch', `/contacts/${dee.id}`, { active: true }).expect(200);
    await send('patch', '/organisation', { crmEnabled: false }).expect(200);
    await get('/me', dee.cookie).expect(401);
    await send('patch', '/organisation', { crmEnabled: true }).expect(200);

    // Another company: what they saw of the first one stays behind, except what they raised.
    const cookie = await signInFirst(app, dee.email, (await send('post', `/contacts/${dee.id}/portal/password`).expect(200)).body.temporaryPassword);
    const own = await raise('Dee’s', cookie);
    expect((await numbers(cookie)).length).toBeGreaterThan(1);
    const { body: moved } = await send('patch', `/contacts/${dee.id}`, { company: globex.number }).expect(200);
    expect(moved.portal).toEqual({ companyTickets: false });
    expect(await numbers(cookie)).toEqual([own.number]);

    const { body: removed } = await send('delete', `/contacts/${dee.id}/portal`).expect(200);
    expect(removed.portal).toBeNull();
    await get('/me', cookie).expect(401);
    const again = (await send('put', `/contacts/${dee.id}/portal`, {}).expect(200)).body;
    expect(again.contact.account.id).toBe(dee.accountId);
    const last = await signInFirst(app, dee.email, again.temporaryPassword);
    await send('post', `/contacts/${dee.id}/erase`).expect(200);
    await get('/me', last).expect(401);
    await http().post('/api/auth/sign-in').send({ email: dee.email, password: again.temporaryPassword }).expect(401);
    const { rows } = await db.execute<{ name: string; email: string }>(sql`select name, email from users where id = ${dee.accountId}`);
    expect(rows[0].name).toBe('Erased contact');
    expect(rows[0].email).not.toContain(run);
  });

  it('takes emails from outsiders as customers, whose password opens nothing until they’re a contact', async () => {
    await send('put', '/inbound-mail', { enabled: true, address: 'help@example.com', host: 'imap.example.com', port: 993, security: 'tls', username: 'u', password: 'mailbox-password', folder: 'INBOX', unknownSenders: 'create', authServer: 'mx.example.com' }).expect(200);
    const from = email('eve');
    expect((await receive(from)).outcome).toBe('ticket');
    const eve = (await seen('/users', admin)).find((u: { email: string }) => u.email === from);
    expect(eve.roles).toEqual(['customer']);
    const { body } = await send('post', `/users/${eve.id}/reset-password`).expect(200);
    await http().post('/api/auth/sign-in').send({ email: from, password: body.temporaryPassword }).expect(401);
    const contact = await made('/contacts', { name: `Eve ${run}`, email: from, company: globex.number });
    const given = (await send('put', `/contacts/${contact.id}/portal`, {}).expect(200)).body;
    expect(given.contact.account.id).toBe(eve.id);
    const cookie = await signInFirst(app, from, given.temporaryPassword);
    expect(await numbers(cookie)).toHaveLength(1);
  });

  it('never mixes a customer’s conversation with anyone else’s', async () => {
    const [byAna, byBen, byGil, byColleague] = await Promise.all([raise('Same A', ana.cookie), raise('Same B', ben.cookie), raise('Same G', gil.cookie), raise('Same C', colleague.cookie)]);
    const merge = (a: { number: string }, b: { number: string }) => send('post', `/tickets/${a.number}/merge`, { into: b.number }, admin);
    await merge(byGil, byAna).expect(400);
    await merge(byColleague, byAna).expect(400);
    await merge(byAna, byColleague).expect(400);
    await send('post', `/tickets/${byColleague.number}/affected`, { userId: ana.accountId }, admin).expect(400);
    await send('post', `/tickets/${byGil.number}/affected`, { userId: ana.accountId }, admin).expect(400);
    await merge(byBen, byAna).expect(200);
    await get(`/tickets/${byAna.number}`, ben.cookie).expect(200);
  });

  it('gives out a file only with a ticket they may see, and never a work note’s', async () => {
    const t = await raise('With files', ana.cookie);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const attach = async (internal: boolean) =>
      (await http().post(`/api/tickets/${t.number}/comments`).set('Cookie', admin).field('body', 'See this').field('internal', String(internal)).attach('files', png, 'shot.png').expect(201)).body.attachments[0].id as string;
    const [open, secret] = [await attach(false), await attach(true)];
    await get(`/tickets/${t.number}/attachments/${open}`, ana.cookie).expect(200);
    await get(`/tickets/${t.number}/attachments/${secret}`, ana.cookie).expect(404);
    await get(`/tickets/${t.number}/attachments/${open}`, gil.cookie).expect(404);
    // Not through a ticket of their own either.
    const mine = await raise('Gil’s own', gil.cookie);
    await get(`/tickets/${mine.number}/attachments/${open}`, gil.cookie).expect(404);
  });
});
