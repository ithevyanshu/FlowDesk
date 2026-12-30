import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Role } from '../src/users/user.js';
import { createApp, createUser, type TestUser, signUp } from './helpers.js';

const ROLES = ['requester', 'agent', 'manager', 'sales', 'viewer', 'problem_manager', 'change_manager', 'asset_manager', 'knowledge_editor', 'desk_setup', 'people_admin', 'sales_manager'] as const;
type Who = (typeof ROLES)[number];
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

/** Every role against every part of the desk, in a workspace with one of each record that isn't theirs. */
describe('What each role opens (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let other: TestUser;
  const people = {} as Record<Who, TestUser>;
  /** What the paths and bodies below name. */
  const at: Record<string, string> = {};
  const run = randomUUID().slice(0, 8);
  const http = () => request(app.getHttpServer());
  const fill = (text: string) => text.replace(/\{(\w+)\}/g, (_, k: string) => (k === 'new' ? randomUUID().slice(0, 12) : at[k]));
  const send = (cookie: string, method: Method, path: string, body?: object) => {
    const req = http()[method](`/api${fill(path)}`).set('Cookie', cookie);
    return body ? req.send(JSON.parse(fill(JSON.stringify(body))) as object) : req;
  };
  const made = async (path: string, body: object) => (await send(admin, 'post', path, body).expect(201)).body as { id: string; number: string; slug: string; tag: string };

  beforeAll(async () => {
    app = await createApp();
    const res = await signUp(app, { organisation: { name: `Module roles ${run}`, kind: 'company' }, admin: { name: 'Owner', email: `owner-${run}@example.com`, password: 'test-password-123' }, timeZone: 'Asia/Kolkata' });
    admin = ([] as string[]).concat(res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');
    at.admin = res.body.id as string;
    await send(admin, 'patch', '/organisation', { crmEnabled: true }).expect(200);
    await Promise.all(ROLES.map(async (role) => (people[role] = await createUser(app, admin, [role]))));
    other = await createUser(app, admin);
    at.other = other.id;
    at.incident = (await made('/tickets', { type: 'incident', title: 'Mail is slow' })).number;
    at.incidentId = (await send(admin, 'get', '/tickets/{incident}').expect(200)).body.id;
    at.problem = (await made('/problems', { title: 'Mail server runs out of memory' })).number;
    at.change = (await made('/changes', { title: 'Add memory' })).number;
    at.class = ((await send(admin, 'get', '/asset-classes').expect(200)).body as { id: string }[])[0].id;
    at.asset = (await made('/assets', { name: 'Mail server', classId: at.class })).tag;
    at.article = (await made('/kb/articles', { title: `Mail ${run}`, body: 'Restart the mail app.' })).slug;
    at.service = (await made('/status/services', { name: 'Mail' })).id;
    at.company = (await made('/companies', { name: `Acme ${run}` })).number;
    at.deal = (await made('/deals', { title: 'Laptops', company: at.company })).number;
    at.group = (await made('/groups', { name: `Servers ${run}` })).id;
  });
  afterAll(() => app?.close());

  const LEADS: Who[] = ['manager'];
  const DESK: Who[] = ['agent', 'manager'];
  const EVERY_MODULE: Who[] = ['viewer', 'problem_manager', 'change_manager', 'asset_manager', 'knowledge_editor', 'desk_setup', 'people_admin'];
  const MATRIX: { method?: Method; path: string; body?: object; allowed: Who[]; ok?: number }[] = [
    { path: '/problems', allowed: [...LEADS, 'viewer', 'problem_manager'] },
    { path: '/problems/{problem}', allowed: [...LEADS, 'viewer', 'problem_manager'] },
    { method: 'post', path: '/problems', body: { title: 'Disks fail' }, allowed: [...LEADS, 'problem_manager'], ok: 201 },
    { method: 'patch', path: '/problems/{problem}', body: { title: 'Mail server is short of memory' }, allowed: [...LEADS, 'problem_manager'] },

    { path: '/changes', allowed: [...LEADS, 'viewer', 'change_manager'] },
    { path: '/changes/{change}', allowed: [...LEADS, 'viewer', 'change_manager'] },
    { method: 'post', path: '/changes', body: { title: 'New disks' }, allowed: [...LEADS, 'change_manager'], ok: 201 },
    { method: 'patch', path: '/changes/{change}', body: { title: 'Add more memory' }, allowed: [...LEADS, 'change_manager'] },
    { path: '/change-setup', allowed: [...LEADS, 'viewer', 'change_manager'] },
    { method: 'post', path: '/change-setup/blackouts', body: { name: 'Year end {new}', startsAt: '2027-03-30T00:00:00Z', endsAt: '2027-04-01T00:00:00Z' }, allowed: ['change_manager'], ok: 201 },

    { path: '/assets', allowed: [...LEADS, 'viewer', 'change_manager', 'asset_manager'] },
    { path: '/assets/{asset}', allowed: [...LEADS, 'viewer', 'change_manager', 'asset_manager'] },
    { method: 'post', path: '/assets', body: { name: 'Web server', classId: '{class}' }, allowed: [...LEADS, 'asset_manager'], ok: 201 },
    { method: 'patch', path: '/assets/{asset}', body: { name: 'Mail server 1' }, allowed: [...LEADS, 'asset_manager'] },
    { method: 'post', path: '/asset-classes', body: { name: 'Class {new}', fields: [] }, allowed: ['asset_manager'], ok: 201 },

    { method: 'post', path: '/kb/articles', body: { title: 'How to {new}', body: 'Open the app and follow what it says.' }, allowed: [...DESK, 'knowledge_editor'], ok: 201 },
    { method: 'patch', path: '/kb/articles/{article}', body: { body: 'Restart the mail app twice.' }, allowed: [...DESK, 'knowledge_editor'] },

    { path: '/tickets/{incident}', allowed: [...DESK, 'viewer', 'problem_manager'] },
    { method: 'patch', path: '/tickets/{incident}', body: { priority: 'P2' }, allowed: DESK },
    { method: 'post', path: '/tickets', body: { type: 'incident', title: 'Mine' }, allowed: ['requester', ...DESK], ok: 201 },
    { path: '/subtasks', allowed: [...DESK, 'viewer'] },
    { path: '/reports/summary', allowed: [...DESK, 'viewer'] },

    { path: '/groups', allowed: [...DESK, 'viewer', 'problem_manager', 'change_manager', 'asset_manager', 'desk_setup', 'people_admin'] },
    { method: 'post', path: '/groups', body: { name: 'Group {new}' }, allowed: ['desk_setup'], ok: 201 },
    { method: 'post', path: '/categories', body: { name: 'Category {new}' }, allowed: ['desk_setup'], ok: 201 },
    { method: 'put', path: '/status/services/{service}', body: { name: 'Mail' }, allowed: ['desk_setup'] },
    { method: 'post', path: '/status/services', body: { name: 'Service {new}' }, allowed: ['desk_setup'], ok: 201 },
    { path: '/sla-definitions', allowed: [...DESK, 'viewer', 'desk_setup'] },

    { path: '/users', allowed: [...DESK, 'viewer', 'problem_manager', 'change_manager', 'asset_manager', 'desk_setup', 'people_admin'] },
    { method: 'post', path: '/users', body: { name: 'New Person', email: 'new-{new}@example.com', roles: ['requester'] }, allowed: ['people_admin'], ok: 201 },
    { method: 'patch', path: '/users/{other}', body: { name: 'Other Person' }, allowed: ['people_admin'] },

    { path: '/companies/{company}', allowed: [...DESK, 'sales', 'sales_manager', 'viewer'] },
    { method: 'patch', path: '/companies/{company}', body: { website: 'https://acme.example' }, allowed: [...DESK, 'sales', 'sales_manager'] },
    { path: '/deals/{deal}', allowed: [...LEADS, 'sales_manager'] },
    { method: 'patch', path: '/deals/{deal}', body: { title: 'Forty laptops' }, allowed: [...LEADS, 'sales_manager'] },
    { method: 'post', path: '/deal-stages', body: { name: 'Stage {new}', probability: 50 }, allowed: ['sales_manager'], ok: 201 },

    // Admins only, whatever part of the desk someone has.
    { path: '/acl-rules', allowed: [] },
    { path: '/system-logs', allowed: [] },
    { path: '/config-sets', allowed: [] },
    { path: '/menu-sections/all', allowed: [] },
    { path: '/export/users', allowed: [] },
    { method: 'patch', path: '/organisation', body: { crmEnabled: false }, allowed: [] },
    { method: 'post', path: '/tables/incidents/fields', body: {}, allowed: [] },
  ].map((row) => ({ ok: 200, method: 'get' as Method, ...row }) as never);

  it.each(MATRIX.map((row) => [`${row.method!.toUpperCase()} ${row.path}`, row] as const))('%s', async (_name, row) => {
    const got: Record<string, number | string> = {};
    const want: Record<string, number | string> = {};
    for (const who of ROLES) {
      const { status } = await send(people[who].cookie, row.method!, row.path, row.body);
      const mayDo = row.allowed.includes(who);
      // A record someone can't see is said not to exist.
      got[who] = !mayDo && [400, 403, 404].includes(status) ? 'refused' : status;
      want[who] = mayDo ? row.ok! : 'refused';
    }
    expect(got).toEqual(want);
  });

  it('imports files into the tables a role works, and shows no others’ imports', async () => {
    const file = (name: string) => ({ filename: 'a.csv', format: 'csv', content: `name,description\n${name},From a file`, mapping: { name: 'name', description: 'description' }, dryRun: false });
    await send(people.desk_setup.cookie, 'post', '/import/groups', file(`Imported ${run}`)).expect(200);
    await send(people.problem_manager.cookie, 'post', '/import/groups', file(`Refused ${run}`)).expect(403);
    await send(people.viewer.cookie, 'post', '/import/groups', file(`Refused ${run}`)).expect(403);
    const seen = async (who: Who) => ((await send(people[who].cookie, 'get', '/imports').expect(200)).body as { table: string }[]).map((i) => i.table);
    expect(await seen('desk_setup')).toEqual(['groups']);
    expect(await seen('knowledge_editor')).toEqual([]);
    await send(people.sales_manager.cookie, 'get', '/imports').expect(403);
  });

  it('reads the help articles and status page with any role', async () => {
    for (const who of EVERY_MODULE) for (const path of ['/kb/articles', '/status', '/me']) await send(people[who].cookie, 'get', path).expect(200);
  });

  it('shows a ticket’s work notes to the roles that read tickets', async () => {
    await send(admin, 'post', '/tickets/{incident}/comments', { body: 'Vendor called back', internal: true });
    for (const who of ['viewer', 'problem_manager'] as const) expect((await send(people[who].cookie, 'get', '/tickets/{incident}/comments').expect(200)).body).toHaveLength(1);
  });

  it('gives a viewer nothing to change', async () => {
    const { body: me } = await send(people.viewer.cookie, 'get', '/me').expect(200);
    const access = (me as { access: Record<string, Record<string, unknown>> }).access;
    const changes = Object.entries(access).flatMap(([table, may]) => (['create', 'write'] as const).filter((op) => may[op]).map((op) => `${op} ${table}`));
    expect(changes).toEqual([]);
  });

  it('adds roles up', async () => {
    const both = await createUser(app, admin, ['requester', 'problem_manager', 'asset_manager']);
    await send(both.cookie, 'get', '/problems/{problem}').expect(200);
    await send(both.cookie, 'get', '/assets/{asset}').expect(200);
    await send(both.cookie, 'post', '/tickets', { type: 'incident', title: 'My own' }).expect(201);
    await send(both.cookie, 'get', '/changes/{change}').expect(404);
  });

  it('lets a problem manager link incidents, and resolve the problem without touching them', async () => {
    const pm = people.problem_manager.cookie;
    await send(pm, 'post', '/problems/{problem}/incidents', { incident: at.incident }).expect(200);
    for (const to of ['investigating', 'known_error', 'resolved']) {
      const res = await send(pm, 'post', '/problems/{problem}/transitions', { to, note: 'More memory fixed it', resolveIncidents: true }).expect(200);
      if (to === 'resolved') expect(res.body.incidentResults).toMatchObject({ resolved: [], left: [{ number: at.incident }] });
    }
    expect((await send(admin, 'get', '/tickets/{incident}').expect(200)).body.status).not.toBe('resolved');
  });

  it('gives work only to group members with the role for it', async () => {
    const member = (who: Who) => send(admin, 'put', `/groups/{group}/members/${people[who].id}`);
    await member('agent').expect(204);
    await member('problem_manager').expect(204);
    await member('change_manager').expect(204);
    await member('viewer').expect(400);
    await member('people_admin').expect(400);
    const give = (path: string, who: Who) => send(admin, 'patch', path, { assignedGroupId: at.group, assigneeId: people[who].id });
    const problem = (await made('/problems', { title: 'Slow disks' })).number;
    await give(`/problems/${problem}`, 'problem_manager').expect(200);
    await give(`/problems/${problem}`, 'agent').expect(400);
    await give('/changes/{change}', 'change_manager').expect(200);
    await give('/changes/{change}', 'problem_manager').expect(400);
    const ticket = (await made('/tickets', { type: 'incident', title: 'For the group' })).number;
    expect((await send(admin, 'post', `/tickets/${ticket}/assign`, { groupId: at.group, assigneeId: people.problem_manager.id })).status).toBeGreaterThanOrEqual(400);
    const { body: groups } = await send(admin, 'get', '/groups').expect(200);
    const members = (groups as { id: string; members: { id: string; works: object }[] }[]).find((g) => g.id === at.group)!.members;
    expect(members.find((m) => m.id === people.agent.id)!.works).toEqual({ tickets: true, problems: false, changes: false });
    expect(members.find((m) => m.id === people.change_manager.id)!.works).toEqual({ tickets: false, problems: false, changes: true });
  });

  describe('a people admin', () => {
    const as = (method: Method, path: string, body?: object) => send(people.people_admin.cookie, method, path, body);
    const person = (roles: Role[]) => ({ name: 'Someone', email: `someone-${randomUUID()}@example.com`, roles });

    it('gives the everyday roles and none above', async () => {
      await as('patch', '/users/{other}', { roles: ['requester', 'agent', 'knowledge_editor'] }).expect(200);
      await as('patch', '/users/{other}', { roles: ['requester', 'manager'] }).expect(403);
      await as('patch', '/users/{other}', { roles: ['requester'] }).expect(200);
      await as('patch', '/users/{other}', { roles: ['requester', 'admin'] }).expect(403);
      await as('patch', '/users/{other}', { roles: ['requester', 'hr'] }).expect(400);
      await as('post', '/users', person(['admin'])).expect(403);
      await as('post', '/users', { ...person(['agent']), password: 'test-password-123' }).expect(403);
      expect((await as('post', '/users', person(['agent'])).expect(201)).body.linkSent).toBe(true);
    });

    it('leaves an admin’s account alone', async () => {
      await as('patch', '/users/{admin}', { name: 'Taken over' }).expect(403);
      await as('patch', '/users/{admin}', { active: false }).expect(403);
      await as('post', '/users/{admin}/reset-password', { by: 'email' }).expect(403);
      // They never learn a password: only whoever has the inbox does.
      await as('post', '/users/{other}/reset-password', { by: 'temporary' }).expect(403);
      await as('post', '/users/{other}/reset-password', { by: 'email' }).expect(200);
    });

    it('can’t change their own roles, only the rest of their account', async () => {
      const me = `/users/${people.people_admin.id}`;
      await as('patch', me, { roles: ['people_admin', 'manager'] }).expect(403);
      await as('patch', me, { name: 'Pat', roles: ['people_admin'] }).expect(200);
    });

    it('can’t import an admin', async () => {
      const file = (role: string) => ({ csv: `name,email,roles\nImported,imported-${randomUUID()}@example.com,${role}`, dryRun: false });
      const { body: refused } = await as('post', '/users/import', file('admin'));
      expect(JSON.stringify(refused)).toContain('Only an admin');
      const { body: users } = await as('get', '/users').expect(200);
      expect((users as { email: string }[]).some((u) => u.email.startsWith('imported-'))).toBe(false);
      await as('post', '/users/import', file('agent')).expect(200);
    });
  });
});
