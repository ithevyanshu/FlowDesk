import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { Db } from '../src/database/db.js';
import { RuleRunner } from '../src/notification-rules/rule-runner.service.js';
import { createApp, createUser, deliverEmails, mailbox, type TestUser, signUp } from './helpers.js';

/** Rules that tell people when records start to meet some conditions: who hears, how often, and who never does. */
describe('Notification rules (e2e)', () => {
  let app: INestApplication<App>;
  let runner: RuleRunner;
  let db: Db;
  let admin: string;
  let other: string;
  let agent: TestUser;
  let manager: TestUser;
  let requester: TestUser;
  let groupId: string;
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'put' | 'delete', path: string, body: object | undefined, cookie = admin) => http()[method](`/api/${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie = admin) => http().get(`/api/${path}`).set('Cookie', cookie);
  const inbox = async (who: { cookie: string }) => (await get('notifications', who.cookie).expect(200)).body as { unread: number; items: { id: string; title: string; body: string; url: string; readAt: string | null }[] };
  const nobody = { people: [], userIds: [], groupIds: [], roles: [] };
  const rule = (over: object = {}) => ({ name: `Rule ${randomUUID().slice(0, 8)}`, table: 'incidents', conditions: 'priority=P1', recipients: { ...nobody, roles: ['manager'] }, subject: '{{number}}: {{title}}', message: 'It is {{status}}, at {{priority}}.', byEmail: false, ...over });
  const make = async (over: object = {}) => (await send('post', 'notification-rules', rule(over)).expect(201)).body as { id: string; name: string };
  const drop = (id: string) => send('delete', `notification-rules/${id}`, undefined).expect(204);
  const incident = async (title: string, over: object = {}) => (await send('post', 'tickets', { type: 'incident', title, priority: 'P1', ...over }, agent.cookie).expect(201)).body as { id: string; number: string };
  const workspace = async () => {
    const run = randomUUID().slice(0, 8);
    const res = await signUp(app, { organisation: { name: `Rules ${run}`, kind: 'company' }, admin: { name: 'Rules Admin', email: `rules-${run}@example.com`, password: 'rules-password-123' } });
    return ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('__Host-sid='))!
      .split(';')[0];
  };

  beforeAll(async () => {
    app = await createApp();
    runner = app.get(RuleRunner);
    db = app.get(getDrizzleToken());
    [admin, other] = [await workspace(), await workspace()];
    [agent, manager, requester] = await Promise.all([createUser(app, admin, ['agent']), createUser(app, admin, ['manager']), createUser(app, admin)]);
    groupId = (await send('post', 'groups', { name: `Desk ${randomUUID().slice(0, 6)}` }).expect(201)).body.id;
    await send('put', `groups/${groupId}/members/${agent.id}`, {}).expect(204);
  });
  afterEach(async () => {
    await db.execute(sql`delete from notification_rules`);
  });
  afterAll(() => app?.close());

  it('is for admins, who see their own workspace’s', async () => {
    const { id } = await make();
    for (const who of [agent, manager, requester]) {
      await get('notification-rules', who.cookie).expect(403);
      await send('post', 'notification-rules', rule(), who.cookie).expect(403);
      await send('post', 'notification-rules/preview', { table: 'incidents' }, who.cookie).expect(403);
    }
    await get(`notification-rules/${id}`, other).expect(404);
    await send('delete', `notification-rules/${id}`, undefined, other).expect(404);
    expect((await get('notification-rules', other).expect(200)).body).toEqual([]);
    await drop(id);
  });

  it('refuses a rule that can’t work, saying why', async () => {
    const refused = async (over: object) => JSON.stringify((await send('post', 'notification-rules', rule(over)).expect(400)).body);
    expect(await refused({ conditions: 'priority=P9' })).toContain('P9');
    expect(await refused({ recipients: nobody })).toContain('Choose who to tell');
    expect(await refused({ recipients: { ...nobody, people: ['owner'] } })).toContain('owner');
    expect(await refused({ byEmail: false, inApp: false })).toContain('Choose email');
    expect(await refused({ message: 'By {{assignee}}' })).toContain('{{assignee}}');
    expect(await refused({ recipients: { ...nobody, userIds: [randomUUID()] } })).toContain('isn’t here any more');
    // Employee records are closed to admins, so no rule reads them.
    await send('post', 'notification-rules', rule({ table: 'employees' })).expect(400);
    const { id, name } = await make();
    await send('post', 'notification-rules', rule({ name: name.toUpperCase() })).expect(409);
    await drop(id);
  });

  it('tells once when a record starts to meet the conditions, and again if it stops and starts', async () => {
    const before = await incident('Here before the rule');
    const { id } = await make();
    await runner.run();
    // What met them already isn't news.
    expect((await inbox(manager)).items).toEqual([]);

    const inc = await incident('Mail is down');
    const minor = await incident('A squeaky chair', { priority: 'P4' });
    await runner.run();
    await runner.run();
    const { items, unread } = await inbox(manager);
    expect(items.map((i) => [i.title, i.body, i.url])).toEqual([[`${inc.number}: Mail is down`, 'It is New, at P1.', `/tickets/${inc.number}`]]);
    expect(unread).toBe(1);

    // However it comes to meet them.
    await send('patch', `tickets/${minor.number}`, { priority: 'P1' }, manager.cookie).expect(200);
    await runner.run();
    expect((await inbox(manager)).items[0].title).toBe(`${minor.number}: A squeaky chair`);
    await send('patch', `tickets/${minor.number}`, { priority: 'P4' }, manager.cookie).expect(200);
    await runner.run();
    await send('patch', `tickets/${minor.number}`, { priority: 'P1' }, manager.cookie).expect(200);
    await runner.run();
    expect((await inbox(manager)).items.filter((i) => i.title.startsWith(minor.number))).toHaveLength(2);
    expect((await inbox(manager)).items.some((i) => i.title.startsWith(before.number))).toBe(false);

    const { body: read } = await send('post', 'notifications/read', { ids: [items[0].id] }, manager.cookie).expect(200);
    expect(read.unread).toBe(2);
    // Nobody reads another's.
    await send('post', 'notifications/read', {}, agent.cookie).expect(200);
    expect((await inbox(manager)).unread).toBe(2);
    expect((await send('post', 'notifications/read', {}, manager.cookie).expect(200)).body.unread).toBe(0);
    // The admin who signed up is a manager as well.
    expect(new Set((await get(`notification-rules/${id}`).expect(200)).body.sent.map((s: { title: string }) => s.title)).size).toBe(2);
    await drop(id);
  });

  it('tells only people who can open the record', async () => {
    const mine = (await send('post', 'tickets', { type: 'incident', title: 'My own laptop' }, requester.cookie).expect(201)).body.number as string;
    // The rule names the requester for every incident, but only theirs opens for them.
    const { id } = await make({ conditions: 'titleLIKElaptop', tellExisting: true, recipients: { ...nobody, userIds: [requester.id] } });
    await incident('Someone else’s laptop');
    await runner.run();
    const { items } = await inbox(requester);
    expect(items.map((i) => i.url)).toEqual([`/portal/tickets/${mine}`]);
    await drop(id);
    // Not a table they have at all.
    const { id: problems } = await make({ table: 'problems', conditions: '', recipients: { ...nobody, userIds: [requester.id, manager.id] } });
    await runner.run();
    await send('post', 'problems', { title: 'Disks fail' }, manager.cookie).expect(201);
    await runner.run();
    expect((await inbox(requester)).items).toHaveLength(1);
    expect((await inbox(manager)).items[0].title).toMatch(/^PRB\d+: Disks fail$/);
    await drop(problems);
  });

  it('emails the people on the record', async () => {
    const { id } = await make({ conditions: 'titleLIKEprinter', byEmail: true, inApp: false, recipients: { ...nobody, people: ['created_by', 'requester'] } });
    await runner.run();
    const inc = (await send('post', 'tickets', { type: 'incident', title: 'The printer <b>jams</b>' }, requester.cookie).expect(201)).body;
    await deliverEmails(app);
    const already = mailbox(app).mails.length;
    await runner.run();
    await deliverEmails(app);
    const sent = mailbox(app).mails.slice(already);
    // Once, though they're both the requester and whoever created it.
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(`${inc.number}: The printer <b>jams</b>`);
    const html = String(sent[0].html);
    expect(html).toContain('&lt;b&gt;jams');
    expect(html).toContain(`/portal/tickets/${inc.number}`);
    // Emailed only: nothing under the bell.
    expect((await inbox(requester)).items.some((i) => i.title.includes('printer'))).toBe(false);
    await drop(id);
  });

  it('tells the members of a record’s group', async () => {
    const { id } = await make({ conditions: 'titleLIKEserver room', recipients: { ...nobody, people: ['group'] } });
    await runner.run();
    const inc = await incident('The server room is hot');
    await runner.run();
    await runner.run();
    const heard = async () => (await inbox(agent)).items.filter((i) => i.title.includes('server room')).length;
    expect(await heard()).toBe(0);
    // It met them while nobody had it: whoever gets it hears of it then, once.
    await db.execute(sql`update tickets set assigned_group_id = ${groupId} where id = ${inc.id}`);
    await runner.run();
    await runner.run();
    expect(await heard()).toBe(1);
    expect((await inbox(agent)).items[0].title).toBe(`${inc.number}: The server room is hot`);
    expect((await inbox(manager)).items.some((i) => i.title.includes('server room'))).toBe(false);
    await drop(id);
  });

  it('doesn’t email someone who lost the record while the email waited', async () => {
    const { id } = await make({ conditions: 'titleLIKEpayroll', byEmail: true, recipients: { ...nobody, userIds: [agent.id, manager.id] } });
    await runner.run();
    // Raised by neither: whoever raised it could open it whatever their role.
    await send('post', 'tickets', { type: 'incident', title: 'The payroll export stops' }).expect(201);
    await deliverEmails(app);
    const already = mailbox(app).mails.length;
    await runner.run();
    await db.execute(sql`update users set roles = '{requester}' where id = ${agent.id}`);
    await deliverEmails(app);
    await db.execute(sql`update users set roles = '{agent}' where id = ${agent.id}`);
    expect(mailbox(app).mails.slice(already).map((m) => JSON.stringify(m.to)).join()).toContain(manager.email);
    expect(mailbox(app).mails.slice(already)).toHaveLength(1);
    await drop(id);
  });

  it('never tells a customer the priority or the rule’s name', () => {
    const customer = { id: manager.id, orgId: randomUUID(), roles: ['customer' as const] };
    const record = { id: randomUUID(), ref: 'INC1', words: { number: 'INC1', title: 'Late', status: 'new', priority: 'P1' }, people: {}, groupId: null };
    const said = (who: typeof customer | { id: string; orgId: string; roles: ['agent'] }) => runner.one({ table: 'incidents', subject: '{{number}} {{priority}}', message: '{{status}} {{priority}}' }, who, record);
    expect(said(customer)).toMatchObject({ title: 'INC1', body: 'New' });
    expect(said({ ...customer, roles: ['agent'] })).toMatchObject({ title: 'INC1 P1', body: 'New P1' });
  });

  it('gets to every record, however many have nobody to tell', async () => {
    const { id } = await make({ conditions: 'titleLIKEbacklog', recipients: { ...nobody, people: ['assignee'] } });
    await runner.run();
    // More than one check takes, all of them nobody's.
    await db.execute(sql`insert into tickets (org_id, number, type, title, description, priority, requester_id, created_by_id)
      select org_id, 'BKL' || left(${id}, 8) || n, 'incident', 'Old backlog', '', 'P4', id, id from users, generate_series(1, 1200) n where users.id = ${agent.id}`);
    await runner.run();
    const { rows } = await db.execute(sql`select count(*) filter (where tried_at is not null)::int as tried from notification_matches where rule_id = ${id}`);
    expect(rows[0].tried).toBe(1000);
    const mine = await incident('A new backlog item');
    await db.execute(sql`update tickets set assignee_id = ${manager.id} where id = ${mine.id}`);
    await runner.run();
    expect((await inbox(manager)).items[0].title).toContain('A new backlog item');
    await db.execute(sql`delete from tickets where title = 'Old backlog'`);
    await drop(id);
  });

  it('reminds while the conditions hold, and gathers many into one', async () => {
    const { id } = await make({ conditions: 'titleLIKEswitch', repeatHours: 24 });
    await runner.run();
    for (let i = 0; i < 6; i++) await incident(`Core switch ${i}`);
    await runner.run();
    const count = async () => (await inbox(manager)).items.filter((i) => i.title.endsWith(': 6 incidents')).length;
    expect(await count()).toBe(1);
    const [digest] = (await inbox(manager)).items;
    expect(digest.body.split('\n')).toHaveLength(6);
    expect(digest.url).toBe('/incidents?filter=titleLIKEswitch');
    await runner.run();
    expect(await count()).toBe(1);
    await db.execute(sql`update notification_matches set told_at = now() - interval '25 hours' where rule_id = ${id}`);
    await runner.run();
    await runner.run();
    expect(await count()).toBe(2);
    await drop(id);
  });

  it('notices what time alone makes true', async () => {
    const inc = await incident('Nobody looks at this', { priority: 'P3' });
    const { id } = await make({ conditions: 'titleLIKENobody looks^updatedOLDERHOURS4' });
    await runner.run();
    const told = async () => (await inbox(manager)).items.filter((i) => i.title.startsWith(inc.number)).length;
    expect(await told()).toBe(0);
    await db.execute(sql`update tickets set updated_at = now() - interval '5 hours' where id = ${inc.id}`);
    await runner.run();
    expect(await told()).toBe(1);
    await drop(id);
  });

  it('starts afresh when switched on again, and tells nobody while off', async () => {
    const { id } = await make({ conditions: 'titleLIKErouter' });
    await runner.run();
    await send('patch', `notification-rules/${id}`, { active: false }).expect(200);
    await incident('The router smokes');
    await runner.run();
    await send('patch', `notification-rules/${id}`, { active: true }).expect(200);
    await runner.run();
    expect((await inbox(manager)).items.some((i) => i.title.includes('router smokes'))).toBe(false);
    await incident('The router burns');
    await runner.run();
    expect((await inbox(manager)).items[0].title).toContain('router burns');
    await drop(id);
  });

  it('shows what meets the conditions, and tries a rule on the admin alone', async () => {
    const { body } = await send('post', 'notification-rules/preview', { table: 'incidents', conditions: 'titleLIKEMail is down' }).expect(200);
    expect(body.total).toBe(1);
    expect(body.examples[0].text).toMatch(/Mail is down$/);
    await send('post', 'notification-rules/preview', { table: 'incidents', conditions: 'nosuch=1' }).expect(400);
    const { id } = await make({ conditions: 'titleLIKEMail is down' });
    const had = (await inbox(manager)).items.length;
    expect((await send('post', `notification-rules/${id}/test`, {}).expect(200)).body).toMatchObject({ meets: true });
    expect((await inbox({ cookie: admin })).items[0].title).toMatch(/^Test: INC\d+: Mail is down$/);
    expect((await inbox(manager)).items).toHaveLength(had);
    await drop(id);
  });

  it('says on its page why a check failed, and carries on with the others', async () => {
    const { id } = await make();
    const { id: fine } = await make({ conditions: 'titleLIKEscanner' });
    await runner.run();
    // A field it used was taken away.
    await db.execute(sql`update notification_rules set conditions = 'u_gone=1' where id = ${id}`);
    await incident('The scanner hums');
    await runner.run();
    expect((await get(`notification-rules/${id}`).expect(200)).body.lastError).toContain('u_gone');
    expect((await inbox(manager)).items[0].title).toContain('scanner hums');
    await drop(id);
    await drop(fine);
  });

  it('forgets an erased contact, and is quiet about tables that are switched off', async () => {
    await send('patch', 'organisation', { crmEnabled: true }).expect(200);
    const { id } = await make({ table: 'contacts', conditions: '', subject: 'New contact: {{title}}', message: '', recipients: { ...nobody, roles: ['admin'] } });
    await runner.run();
    const { body: contact } = await send('post', 'contacts', { name: 'Vani Rao', email: `vani-${randomUUID().slice(0, 6)}@example.org` }).expect(201);
    await runner.run();
    const named = async () => (await inbox({ cookie: admin })).items.filter((i) => i.title.includes('Vani Rao')).length;
    expect(await named()).toBe(1);
    await send('post', `contacts/${contact.id}/erase`, {}).expect(200);
    expect(await named()).toBe(0);
    await send('patch', 'organisation', { crmEnabled: false }).expect(200);
    await runner.run();
    expect((await get(`notification-rules/${id}`).expect(200)).body.lastError).toContain('switched off');
    await drop(id);
  });

  describe('changing records', () => {
    const none = { groupId: null, assigneeId: null, priority: null, status: null, statusNote: '', fields: [], subtask: null, note: '' };
    const acting = (actions: object, over: object = {}) => ({ recipients: nobody, actions: { ...none, ...actions }, ...over });
    const ticket = async (n: string) => (await get(`tickets/${n}`).expect(200)).body;
    const runs = async (id: string) => (await get(`notification-rules/${id}`).expect(200)).body.runs as { record: string; result: string; ok: boolean }[];

    it('assigns, sets, notes and adds a subtask once, and tells whoever it assigned', async () => {
      const { body: field } = await send('post', 'tables/incidents/fields', { label: 'Shift', type: 'choice', options: ['Day', 'Night'] }).expect(201);
      const { id } = await make(
        acting(
          { groupId, assigneeId: agent.id, priority: 'P2', fields: [{ key: field.key, value: 'Night' }], note: 'Printer {{number}} goes to the desk', subtask: { title: 'Check toner for {{number}}', groupId } },
          { conditions: 'titleLIKEplotter', recipients: { ...nobody, people: ['assignee'] } },
        ),
      );
      await runner.run();
      const inc = await incident('The plotter jams', { priority: 'P4' });
      await runner.run();
      await runner.run();
      const t = await ticket(inc.number);
      expect([t.assignee.id, t.group.id, t.priority, t.custom[field.key]]).toEqual([agent.id, groupId, 'P2', 'Night']);
      const { body: tasks } = await get(`subtasks?parent=${inc.number}`).expect(200);
      expect(tasks.items.map((s: { title: string }) => s.title)).toEqual([`Check toner for ${inc.number}`]);
      const { body: comments } = await get(`tickets/${inc.number}/comments`).expect(200);
      expect(comments.map((c: { body: string; internal: boolean }) => [c.body, c.internal])).toEqual([[`Printer ${inc.number} goes to the desk`, true]]);
      expect((await inbox(agent)).items.filter((i) => i.title.startsWith(inc.number))).toHaveLength(1);
      expect(await runs(id)).toMatchObject([{ record: inc.number, ok: true, result: 'Assigned, Priority P2, 1 field set, Work note added, Subtask added' }]);
      const { body: history } = await get(`tickets/${inc.number}/activity`).expect(200);
      expect(history.filter((a: { action: string; actor: unknown }) => a.action === 'rule_ran' && !a.actor)).toHaveLength(1);
      await drop(id);
    });

    it('leaves alone what met the conditions already, and records it told of before it could change them', async () => {
      const old = await incident('An old kiosk');
      const { id, name } = await make({ conditions: 'titleLIKEkiosk' });
      await runner.run();
      const told = await incident('A told kiosk');
      await runner.run();
      await send('put', `notification-rules/${id}`, rule({ name, conditions: 'titleLIKEkiosk', ...acting({ priority: 'P3' }) })).expect(200);
      await runner.run();
      expect([(await ticket(old.number)).priority, (await ticket(told.number)).priority]).toEqual(['P1', 'P1']);
      const fresh = await incident('A new kiosk');
      await runner.run();
      expect((await ticket(fresh.number)).priority).toBe('P3');
      await drop(id);
    });

    it('gives up on a record that keeps being changed back, and says so', async () => {
      const { id } = await make(acting({ priority: 'P2' }, { conditions: 'titleLIKEseesaw^priority=P3' }));
      await runner.run();
      const inc = await incident('A seesaw', { priority: 'P3' });
      for (let i = 0; i < 7; i++) {
        await runner.run();
        await runner.run();
        await send('patch', `tickets/${inc.number}`, { priority: 'P3' }).expect(200);
      }
      const did = await runs(id);
      expect(did.filter((r) => r.ok)).toHaveLength(5);
      expect(did.filter((r) => !r.ok).map((r) => r.result)).toEqual([expect.stringContaining('5 times within a day')]);
      await drop(id);
    });

    it('says what it couldn’t do, and resolves only what a person could', async () => {
      const { id } = await make(acting({ status: 'resolved', statusNote: 'Fixed by the nightly restart' }, { conditions: 'titleLIKEflicker' }));
      await runner.run();
      const idle = await incident('Lights flicker');
      const { id: working } = await make(acting({ status: 'resolved', statusNote: 'Fixed by the nightly restart' }, { conditions: 'titleLIKEhums^status=in_progress' }));
      await runner.run();
      const inc = await incident('The fan hums', { assignedGroupId: groupId });
      await send('patch', `tickets/${inc.number}`, { assignedGroupId: groupId, assigneeId: agent.id }).expect(200);
      await send('post', `tickets/${inc.number}/transitions`, { to: 'in_progress' }, agent.cookie).expect(200);
      await runner.run();
      expect((await runs(id))[0]).toMatchObject({ record: idle.number, ok: false, result: expect.stringContaining('cannot move') });
      expect(await ticket(inc.number)).toMatchObject({ status: 'resolved', resolutionNote: 'Fixed by the nightly restart' });
      await drop(id);
      await drop(working);
    });

    it('does nothing once whoever saved it is no longer an admin, until one saves it again', async () => {
      const { id } = await make(acting({ priority: 'P4' }, { conditions: 'titleLIKElantern' }));
      await runner.run();
      await db.execute(sql`update notification_rules set run_as_id = ${agent.id} where id = ${id}`);
      const inc = await incident('A lantern');
      await runner.run();
      expect((await ticket(inc.number)).priority).toBe('P1');
      const { body } = await get(`notification-rules/${id}`).expect(200);
      expect(body.lastError).toContain('Save it again');
      await send('patch', `notification-rules/${id}`, { active: true }).expect(200);
      await runner.run();
      expect((await ticket(inc.number)).priority).toBe('P4');
      await drop(id);
    });

    it('refuses changes the records can’t take', async () => {
      const refused = async (actions: object, over: object = {}) => JSON.stringify((await send('post', 'notification-rules', rule(acting(actions, over))).expect(400)).body);
      expect(await refused({})).toContain('or what the rule changes');
      expect(await refused({ priority: 'P2' }, { table: 'changes', conditions: '' })).toContain('priority');
      expect(await refused({ status: 'closed' })).toContain('closed');
      expect(await refused({ status: 'resolved' })).toContain('resolution');
      expect(await refused({ fields: [{ key: 'u_nosuch', value: 'x' }] })).toContain('u_nosuch');
      expect(await refused({ groupId: randomUUID() })).toContain('isn’t here any more');
      expect(await refused({ note: '{{secret}}' })).toContain('{{secret}}');
    });
  });
});
