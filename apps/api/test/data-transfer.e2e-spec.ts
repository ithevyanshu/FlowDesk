import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { Db } from '../src/database/db.js';
import { createApp, createUser, signInAdmin, type TestUser } from './helpers.js';

describe('Data export (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let other: TestUser;
  let mine: string;
  let theirs: string;
  let fieldKey: string;
  const http = () => request(app.getHttpServer());
  const raise = async (user: TestUser, title: string, extra: object = {}) =>
    (await http().post('/api/tickets').set('Cookie', user.cookie).send({ type: 'incident', title, description: 'From the export test', ...extra }).expect(201)).body.number as string;

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    requester = await createUser(app, admin);
    other = await createUser(app, admin);
    const field = await http().post('/api/tables/incidents/fields').set('Cookie', admin).send({ label: 'Asset tag', type: 'text' }).expect(201);
    fieldKey = field.body.key;
    mine = await raise(requester, '=HYPERLINK("http://evil.example")', { custom: { [fieldKey]: 'LAP-0042' } });
    theirs = await raise(other, 'Someone else’s printer');
  });

  afterAll(async () => {
    await http().delete(`/api/tables/incidents/fields/${fieldKey}`).set('Cookie', admin);
    await app?.close();
  });

  it('download a list as CSV, with what the person may see and nothing more', async () => {
    const res = await http().get('/api/export/incidents?format=csv').set('Cookie', requester.cookie).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="incidents-\d{12}\.csv"$/);
    const text = res.text.replace(/^\uFEFF/, '');
    const [header] = text.split('\r\n');
    expect(header).toContain('Number,Status,Priority,Title');
    expect(header).toContain('Asset tag');
    expect(text).toContain(mine);
    expect(text).toContain('LAP-0042');
    expect(text).toContain(requester.email);
    // Their own ticket only, and its title can't run as a spreadsheet formula.
    expect(text).not.toContain(theirs);
    expect(text).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
  });

  it('apply the list’s filters', async () => {
    const open = await http().get(`/api/export/incidents?format=json&status=new,assigned&q=${mine}`).set('Cookie', admin).expect(200);
    expect(JSON.parse(open.text).rows.map((r: { number: string }) => r.number)).toEqual([mine]);
    const resolved = await http().get(`/api/export/incidents?format=json&status=resolved&q=${mine}`).set('Cookie', admin).expect(200);
    expect(JSON.parse(resolved.text).rows).toEqual([]);
    await http().get('/api/export/incidents?status=not_a_status').set('Cookie', admin).expect(400);
    await http().get('/api/export/incidents?format=xlsx').set('Cookie', admin).expect(400);
    await http().get('/api/export/tickets').set('Cookie', admin).expect(400);
  });

  it('write XML with one element per field', async () => {
    const res = await http().get(`/api/export/incidents?format=xml&q=${mine}`).set('Cookie', admin).expect(200);
    expect(res.headers['content-type']).toContain('application/xml');
    expect(res.text).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<flowdesk table="incidents" instance="[^"]+" exported="[^"]+" rows="1">/);
    expect(res.text).toContain(`<number>${mine}</number>`);
    expect(res.text).toContain(`<${fieldKey}>LAP-0042</${fieldKey}>`);
    expect(res.text).toContain('<title>=HYPERLINK(&quot;http://evil.example&quot;)</title>');
  });

  it('keep people’s details to admins, and never export sign-in secrets', async () => {
    await http().get('/api/export/users').set('Cookie', requester.cookie).expect(403);
    const res = await http().get('/api/export/users?format=json').set('Cookie', admin).expect(200);
    const body = JSON.parse(res.text);
    expect(body.columns.map((c: { key: string }) => c.key)).toEqual(expect.arrayContaining(['email', 'roles', 'groups', 'active']));
    expect(res.text).not.toMatch(/password|hash|mfa|token/i);
    expect(body.rows.find((r: { email: string }) => r.email === requester.email)).toMatchObject({ roles: ['requester'], active: 'true' });
  });

  it('export setup tables people may read', async () => {
    for (const table of ['groups', 'categories', 'catalog', 'knowledge', 'slas', 'subtasks']) {
      const res = await http().get(`/api/export/${table}?format=csv`).set('Cookie', admin).expect(200);
      expect(res.text.startsWith('\uFEFFSys ID,')).toBe(true);
    }
    // Requesters can't read SLA definitions or groups' members.
    await http().get('/api/export/slas').set('Cookie', requester.cookie).expect(403);
  });
});

describe('Data import (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let agent: TestUser;
  let requester: TestUser;
  const http = () => request(app.getHttpServer());
  const tag = Math.random().toString(36).slice(2, 8);
  const importFile = (table: string, body: object, cookie = admin) => http().post(`/api/import/${table}`).set('Cookie', cookie).send(body);

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    agent = await createUser(app, admin, ['agent']);
    requester = await createUser(app, admin);
  });

  afterAll(() => app?.close());

  it('preview a file: suggest a mapping, then say what each row would do without writing', async () => {
    const csv = `Name,Description,Manager,Colour\nNet ${tag},Switches and Wi-Fi,${agent.email},blue\nDesk ${tag},,nobody@example.com,\n,No name,,\n`;
    const res = await importFile('groups', { format: 'csv', content: csv }).expect(200);
    expect(res.body.mapping).toEqual({ Name: 'name', Description: 'description', Manager: 'manager', Colour: '' });
    expect(res.body.rows).toEqual([
      { row: 1, action: 'create', ref: `Net ${tag}` },
      { row: 2, action: 'error', message: 'No active person with the email nobody@example.com' },
      { row: 3, action: 'error', message: expect.stringContaining('name') },
    ]);
    expect(res.body.counts).toEqual({ created: 1, updated: 0, unchanged: 0, failed: 2 });
    const groups = await http().get('/api/groups').set('Cookie', admin).expect(200);
    expect(groups.body.map((g: { name: string }) => g.name)).not.toContain(`Net ${tag}`);
  });

  it('import only when every row is good, unless told to skip the bad ones; then match by name', async () => {
    const csv = `name,description\nNet ${tag},Switches\nBad,\n`;
    const content = csv.replace('Bad,', 'B,'); // a name too short to be valid
    await importFile('groups', { format: 'csv', content, dryRun: false }).expect(400);
    const done = await importFile('groups', { format: 'csv', content, filename: 'groups.csv', dryRun: false, skipErrors: true }).expect(200);
    expect(done.body.counts).toEqual({ created: 1, updated: 0, unchanged: 0, failed: 1 });
    expect(done.body.importId).toEqual(expect.any(String));

    const again = await importFile('groups', { format: 'csv', content: `name,description\nNet ${tag},Switches\nnet ${tag.toUpperCase()},Dup\n` }).expect(200);
    expect(again.body.rows[0]).toMatchObject({ action: 'unchanged', ref: `Net ${tag}` });
    expect(again.body.rows[1]).toMatchObject({ action: 'error', message: `Row 1 already has Net ${tag}` });
    const changed = await importFile('groups', { format: 'csv', content: `name,description\nNet ${tag},Switches and Wi-Fi\n`, dryRun: false }).expect(200);
    expect(changed.body.rows[0]).toMatchObject({ action: 'update', ref: `Net ${tag}` });

    const history = await http().get('/api/imports').set('Cookie', admin).expect(200);
    expect(history.body[1]).toMatchObject({ table: 'groups', filename: 'groups.csv', counts: { created: 1, failed: 1 }, created: [`Net ${tag}`] });
    await http().get('/api/imports').set('Cookie', requester.cookie).expect(403);
  });

  it('create tickets for someone else from XML, routed and assigned, without emailing anyone', async () => {
    const xml = `<?xml version="1.0"?><xml>
      <incident><short_description>Badge reader ${tag} dead</short_description><caller_id>${requester.email}</caller_id><priority>2 - High</priority><assignment_group>Net ${tag}</assignment_group><assigned_to>${agent.email}</assigned_to></incident>
      <incident><short_description>Bad priority ${tag}</short_description><priority>urgent</priority></incident>
    </xml>`;
    const preview = await importFile('incidents', { format: 'xml', content: xml, match: 'none' }).expect(200);
    expect(preview.body.mapping).toMatchObject({ short_description: 'title', caller_id: 'requester', assignment_group: 'assignment_group', assigned_to: 'assigned_to' });
    expect(preview.body.rows[1]).toMatchObject({ action: 'error', message: 'Priority “urgent” isn’t P1, P2, P3 or P4' });

    // The agent must be in the group to be assigned.
    const groups = await http().get('/api/groups').set('Cookie', admin).expect(200);
    const net = groups.body.find((g: { name: string }) => g.name === `Net ${tag}`);
    await http().put(`/api/groups/${net.id}/members/${agent.id}`).set('Cookie', admin).expect((res) => expect(res.status).toBeLessThan(300));

    const done = await importFile('incidents', { format: 'xml', content: xml, match: 'none', dryRun: false, skipErrors: true }).expect(200);
    const number = done.body.rows[0].ref;
    expect(number).toMatch(/^INC\d+$/);
    const ticket = await http().get(`/api/tickets/${number}`).set('Cookie', admin).expect(200);
    expect(ticket.body).toMatchObject({ title: `Badge reader ${tag} dead`, priority: 'P2', requester: { email: requester.email }, group: { name: `Net ${tag}` }, assignee: { id: agent.id } });
    // Quiet: no notification about this ticket was queued.
    const queued = await app.get<Db>(getDrizzleToken()).execute(sql`select count(*)::int as n from nest_outbox.messages where payload::text like ${`%${ticket.body.id}%`}`);
    expect(queued.rows[0]).toEqual({ n: 0 });
    // …and asking for emails does queue them, so the check above means something.
    const loud = await importFile('incidents', { format: 'csv', content: `Title\nLoud ${tag} ticket\n`, match: 'none', dryRun: false, notify: true }).expect(200);
    const loudTicket = await http().get(`/api/tickets/${loud.body.rows[0].ref}`).set('Cookie', admin).expect(200);
    const loudQueued = await app.get<Db>(getDrizzleToken()).execute(sql`select count(*)::int as n from nest_outbox.messages where payload::text like ${`%${loudTicket.body.id}%`}`);
    expect((loudQueued.rows[0] as { n: number }).n).toBeGreaterThan(0);

    // Matched by number: the same file updates instead, and a title change is noted, not made.
    const update = await importFile('incidents', { format: 'csv', content: `Number,Title,Priority\n${number},Renamed,P1\n`, dryRun: false }).expect(200);
    expect(update.body.rows[0]).toEqual({ row: 1, action: 'update', ref: number, message: 'Title and description stay as they are on existing tickets.' });
    expect((await http().get(`/api/tickets/${number}`).set('Cookie', admin).expect(200)).body).toMatchObject({ priority: 'P1', title: `Badge reader ${tag} dead` });
    const missing = await importFile('incidents', { format: 'csv', content: `Number,Title\nINC9999999,Ghost\n` }).expect(200);
    expect(missing.body.rows[0]).toMatchObject({ action: 'error', message: 'No INC9999999 here' });
  });

  it('round-trip an export: what comes back unchanged changes nothing', async () => {
    const exported = await http().get('/api/export/groups?format=xml').set('Cookie', admin).expect(200);
    const back = await importFile('groups', { format: 'xml', content: exported.text, match: 'sys_id' }).expect(200);
    expect(back.body.mapping).toMatchObject({ sys_id: 'sys_id', name: 'name', manager: 'manager' });
    expect(back.body.counts.failed).toBe(0);
    expect(back.body.counts.unchanged).toBe(back.body.rows.length);
  });

  it('let only staff with the right import, and refuse attack files', async () => {
    await importFile('groups', { format: 'csv', content: 'name\nX group\n' }, requester.cookie).expect(403);
    await importFile('groups', { format: 'csv', content: 'name\nX group\n' }, agent.cookie).expect(403);
    const bomb = '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><x><r><name>&b;</name></r></x>';
    const res = await importFile('groups', { format: 'xml', content: bomb }).expect(400);
    expect(res.body.message).toContain('DOCTYPE');
    await importFile('groups', { format: 'csv', content: 'name\nX\n', mapping: { name: 'password' } }).expect(400);
    await importFile('tickets', { format: 'csv', content: 'name\nX\n' }).expect(400);
  });
});
