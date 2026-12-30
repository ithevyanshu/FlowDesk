import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, deliverEmails, mailbox, signInAdmin, type TestUser } from './helpers.js';

describe('Changes (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  let anna: TestUser;
  let ben: TestUser;
  let boardId: string;
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'put' | 'patch' | 'delete', path: string, body: object = {}, cookie = agent.cookie) =>
    http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const post = (path: string, body: object, cookie = agent.cookie) => send('post', path, body, cookie);
  const get = (path: string, cookie = agent.cookie) => http().get(`/api${path}`).set('Cookie', cookie);
  const move = (number: string, body: object) => post(`/changes/${number}/transitions`, body);

  // Each test plans in its own month, so windows only meet where a test means them to.
  let month = 0;
  const day = (n: number, hour = 10) => new Date(Date.UTC(2031, month, n, hour)).toISOString();
  const plan = (from = 5, to = 6) => ({ plannedStart: day(from), plannedEnd: day(to), implementationPlan: 'Swap the disks', backoutPlan: 'Put the old ones back' });
  const raise = async (body: object = {}) => (await post('/changes', { title: 'Replace mail disks', ...plan(), ...body }).expect(201)).body;

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [requester, agent, anna, ben] = await Promise.all([createUser(app, admin), createUser(app, admin, ['manager']), createUser(app, admin, ['manager']), createUser(app, admin, ['manager'])]);
    boardId = (await post('/groups', { name: `Change board ${Date.now()}` }, admin).expect(201)).body.id;
    for (const id of [agent.id, anna.id, ben.id]) await send('put', `/groups/${boardId}/members/${id}`, {}, admin).expect(204);
    await send('patch', '/change-setup/settings', { boardGroupId: boardId, boardApprovals: null, emergencyGroupId: boardId, emergencyApprovals: 1 }, admin).expect(200);
  });
  afterAll(async () => {
    await send('patch', '/change-setup/settings', { boardGroupId: null, emergencyGroupId: null }, admin);
    await app?.close();
  });
  beforeEach(() => {
    month += 1;
  });

  it('takes a normal change through its whole board and on to closed', async () => {
    const chg = await raise();
    expect(chg).toMatchObject({ number: expect.stringMatching(/^CHG\d{7}$/), type: 'normal', status: 'new', missing: [] });
    await move(chg.number, { to: 'assess' }).expect(200);
    await move(chg.number, { to: 'scheduled' }).expect(400);
    await move(chg.number, { to: 'authorize' }).expect(200);
    await move(chg.number, { to: 'scheduled' }).expect(400);
    // The person who raised it is on the board, but doesn't decide.
    const { body: chain } = await get(`/changes/${chg.number}/approvals`).expect(200);
    expect(chain.steps.map((s: { approver: { id: string } }) => s.approver.id).sort()).toEqual([anna.id, ben.id].sort());
    expect(chain).toMatchObject({ needed: 2, canDecide: false });
    await post(`/changes/${chg.number}/approvals`, { decision: 'approve' }).expect(403);
    await deliverEmails(app);
    expect(mailbox(app).filter({ to: anna.email }).at(-1)?.subject).toContain(`[${chg.number}] Approval needed`);
    const { body: inbox } = await get('/approvals', anna.cookie).expect(200);
    expect(inbox.some((a: { change: { number: string } | null }) => a.change?.number === chg.number)).toBe(true);

    await post(`/changes/${chg.number}/approvals`, { decision: 'approve' }, anna.cookie).expect(200);
    await post(`/changes/${chg.number}/approvals`, { decision: 'approve' }, anna.cookie).expect(409);
    expect((await get(`/changes/${chg.number}`)).body.status).toBe('authorize');
    // What the board approves can't change under it.
    await send('patch', `/changes/${chg.number}`, { backoutPlan: 'None' }).expect(400);
    await post(`/changes/${chg.number}/approvals`, { decision: 'approve', comment: 'Go ahead' }, ben.cookie).expect(200);
    expect((await get(`/changes/${chg.number}`)).body.status).toBe('scheduled');

    expect((await move(chg.number, { to: 'implement' }).expect(200)).body.assignee.id).toBe(agent.id);
    await move(chg.number, { to: 'review' }).expect(400);
    await move(chg.number, { to: 'review', note: 'Disks swapped' }).expect(200);
    await move(chg.number, { to: 'closed', note: 'All good' }).expect(400);
    const { body: closed } = await move(chg.number, { to: 'closed', note: 'All good', outcome: 'successful' }).expect(200);
    expect(closed).toMatchObject({ status: 'closed', outcome: 'successful', closeNote: 'All good', allowedTransitions: [], canEdit: false });
    const { body: log } = await get(`/changes/${chg.number}/activity`).expect(200);
    expect(log.filter((a: { action: string }) => a.action === 'approved')).toHaveLength(2);
  });

  it('goes back to Assess when anyone rejects it, and asks a new round after', async () => {
    const chg = await raise();
    await move(chg.number, { to: 'assess' }).expect(200);
    await move(chg.number, { to: 'authorize' }).expect(200);
    await post(`/changes/${chg.number}/approvals`, { decision: 'reject' }, anna.cookie).expect(400);
    const { body: rejected } = await post(`/changes/${chg.number}/approvals`, { decision: 'reject', comment: 'No test plan' }, anna.cookie).expect(200);
    expect(rejected.steps.map((s: { state: string }) => s.state).sort()).toEqual(['rejected', 'skipped']);
    await send('patch', `/changes/${chg.number}`, { testPlan: 'Send a mail' }).expect(200);
    await move(chg.number, { to: 'authorize' }).expect(200);
    const { body: again } = await get(`/changes/${chg.number}/approvals`, anna.cookie).expect(200);
    expect(again).toMatchObject({ round: 2, canDecide: true });
    expect(again.steps.every((s: { state: string }) => s.state === 'pending')).toBe(true);
    await move(chg.number, { to: 'cancelled' }).expect(400);
    await move(chg.number, { to: 'cancelled', note: 'Not needed' }).expect(200);
    expect((await get('/approvals', anna.cookie)).body.some((a: { change: { number: string } | null }) => a.change?.number === chg.number)).toBe(false);
  });

  it('needs one approval for an emergency change', async () => {
    const chg = await raise({ type: 'emergency' });
    await move(chg.number, { to: 'assess' }).expect(200);
    await move(chg.number, { to: 'authorize' }).expect(200);
    const { body } = await post(`/changes/${chg.number}/approvals`, { decision: 'approve' }, ben.cookie).expect(200);
    expect(body.steps.map((s: { state: string }) => s.state).sort()).toEqual(['approved', 'skipped']);
    expect((await get(`/changes/${chg.number}`)).body.status).toBe('scheduled');
  });

  it('lets a standard change from an approved template skip the board', async () => {
    const template = { name: `Restart a server ${Date.now()}`, implementationPlan: 'Restart it', backoutPlan: 'Start it by hand', services: ['Web'], approved: false };
    await post('/change-setup/templates', template).expect(403);
    const { body: t } = await post('/change-setup/templates', template, admin).expect(201);
    const standard = { type: 'standard', templateId: t.id, title: 'Restart web-1', plannedStart: day(5), plannedEnd: day(6) };
    await post('/changes', standard).expect(400);
    await send('put', `/change-setup/templates/${t.id}`, { ...template, approved: true }, admin).expect(200);
    await post('/changes', { ...standard, templateId: undefined }).expect(400);
    const { body: chg } = await post('/changes', standard).expect(201);
    expect(chg).toMatchObject({ implementationPlan: 'Restart it', services: ['Web'], template: { id: t.id } });
    await send('patch', `/changes/${chg.number}`, { implementationPlan: 'Something else' }).expect(400);
    await move(chg.number, { to: 'assess' }).expect(200);
    expect((await move(chg.number, { to: 'scheduled' }).expect(200)).body.status).toBe('scheduled');
  });

  it('warns when two changes in one window touch the same service', async () => {
    // Named for this run: earlier runs' changes are still in the test database.
    const mail = `Mail ${Date.now()}`;
    const first = await raise({ services: [mail, `VPN ${mail}`] });
    const second = await raise({ services: [mail.toLowerCase()], title: 'Upgrade mail', plannedStart: day(5, 20), plannedEnd: day(8) });
    const later = await raise({ services: [mail], plannedStart: day(8), plannedEnd: day(9) });
    // Only changes being planned or done count, not ideas.
    expect((await get(`/changes/${first.number}`)).body.conflicts).toEqual([]);
    for (const c of [first, second, later]) await move(c.number, { to: 'assess' }).expect(200);
    const { body } = await get(`/changes/${first.number}`).expect(200);
    expect(body.conflicts).toEqual([expect.objectContaining({ number: second.number, services: [mail] })]);
    const { body: calendar } = await get(`/changes/calendar?from=${day(1)}&to=${day(28)}`).expect(200);
    const on = (n: string) => calendar.changes.find((c: { number: string }) => c.number === n);
    expect(on(second.number).conflicts.map((c: { number: string }) => c.number)).toEqual([first.number]);
    expect(on(later.number).conflicts).toEqual([]);
  });

  it('asks for a reason to schedule inside a blackout', async () => {
    const window = { name: 'Year-end close', startsAt: day(1), endsAt: day(20) };
    await post('/change-setup/blackouts', window).expect(403);
    await post('/change-setup/blackouts', { ...window, endsAt: day(1) }, admin).expect(400);
    const { body: blackout } = await post('/change-setup/blackouts', window, admin).expect(201);
    const chg = await raise();
    expect(chg.blackouts).toEqual([expect.objectContaining({ name: 'Year-end close' })]);
    await move(chg.number, { to: 'assess' }).expect(200);
    const { body: refused } = await move(chg.number, { to: 'authorize' }).expect(400);
    expect(refused.message).toContain('Year-end close');
    await send('patch', `/changes/${chg.number}`, { overrideReason: 'The disks are failing' }).expect(200);
    await move(chg.number, { to: 'authorize' }).expect(200);
    await send('delete', `/change-setup/blackouts/${blackout.id}`, {}, admin).expect(204);
  });

  it('refuses a plan with gaps', async () => {
    await post('/changes', { title: 'Backwards', plannedStart: day(6), plannedEnd: day(5) }).expect(400);
    const { body: chg } = await post('/changes', { title: 'Only an idea' }).expect(201);
    expect(chg.missing).toEqual(['planned start', 'planned end', 'implementation plan', 'backout plan']);
    await move(chg.number, { to: 'assess' }).expect(200);
    await move(chg.number, { to: 'authorize' }).expect(400);
  });

  it('links to incidents and problems, seen from both', async () => {
    const { body: inc } = await post('/tickets', { type: 'incident', title: 'Mail is down' }, requester.cookie).expect(201);
    const { body: prb } = await post('/problems', { title: 'Disks fail' }).expect(201);
    const chg = await raise({ links: [inc.number] });
    const { body: linked } = await post(`/changes/${chg.number}/links`, { record: prb.number }).expect(200);
    expect([linked.tickets[0].number, linked.problems[0].number]).toEqual([inc.number, prb.number]);
    for (const n of [inc.number, prb.number]) expect((await get(`/changes/linked/${n}`).expect(200)).body).toMatchObject({ canLink: true, items: [{ number: chg.number }] });
    await get(`/changes/linked/${inc.number}`, requester.cookie).expect(403);
    const { body: theirs } = await get(`/tickets/${inc.number}/activity`, requester.cookie).expect(200);
    expect(theirs.some((a: { action: string }) => a.action.startsWith('change_'))).toBe(false);
    expect((await send('delete', `/changes/${chg.number}/links/${inc.number}`).expect(200)).body.tickets).toEqual([]);
  });

  it('keeps changes from requesters, and setup for admins', async () => {
    const chg = await raise();
    await get('/changes', requester.cookie).expect(403);
    await get(`/changes/${chg.number}`, requester.cookie).expect(404);
    await get('/change-setup', requester.cookie).expect(403);
    await send('patch', '/change-setup/settings', { boardApprovals: 1 }).expect(403);
  });

  it('exports and imports changes, and finds them in search', async () => {
    const chg = await raise({ services: ['Email', 'VPN'], title: 'Export me' });
    const { text } = await get(`/export/changes?format=csv&q=${chg.number}`).expect(200);
    expect(text).toContain('Email; VPN');
    const { body: same } = await post('/import/changes', { format: 'csv', content: text, match: 'key' }).expect(200);
    expect(same.counts).toMatchObject({ unchanged: 1, failed: 0 });
    const content = `title,type,services,planned_start,planned_end\nImported change,emergency,Wi-Fi; VPN,${day(3)},${day(4)}\nBad one,odd,,,\n`;
    const { body: plan1 } = await post('/import/changes', { format: 'csv', content, match: 'none' }).expect(200);
    expect(plan1.counts).toMatchObject({ created: 1, failed: 1 });
    await post('/import/changes', { format: 'csv', content, match: 'none', dryRun: false, skipErrors: true }).expect(200);
    const { body: list } = await get('/changes?q=Imported%20change').expect(200);
    expect(list.items[0]).toMatchObject({ type: 'emergency', services: ['Wi-Fi', 'VPN'] });
    expect((await get(`/search?q=${chg.number}&limit=5`)).body.exact).toMatchObject({ url: `/changes/${chg.number}` });
  });
});
