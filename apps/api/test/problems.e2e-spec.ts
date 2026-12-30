import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, joinGroup, signInAdmin, type TestUser } from './helpers.js';

describe('Problems (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  let deskId: string;
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, cookie = agent.cookie) => http().post(`/api${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie = agent.cookie) => http().get(`/api${path}`).set('Cookie', cookie);

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [requester, agent] = await Promise.all([createUser(app, admin), createUser(app, admin, ['manager'])]);
    deskId = await joinGroup(app, admin, 'Service Desk', agent.id);
  });
  afterAll(() => app?.close());

  const incident = async (title = 'Mail stops syncing') => (await post('/tickets', { type: 'incident', title }, requester.cookie).expect(201)).body.number as string;
  const problem = async (body: object = {}) => (await post('/problems', { title: 'Mail server runs out of memory', ...body }).expect(201)).body;

  it('raises a numbered problem from an incident and shows each on the other', async () => {
    const inc = await incident();
    const prb = await problem({ incidents: [inc], assignedGroupId: deskId, priority: 'P2' });
    expect(prb).toMatchObject({ number: expect.stringMatching(/^PRB\d{7}$/), status: 'new', priority: 'P2', group: { name: 'Service Desk' }, openIncidents: 1 });
    expect(prb.incidents.map((i: { number: string }) => i.number)).toEqual([inc]);

    const { body: ticket } = await get(`/tickets/${inc}`).expect(200);
    expect(ticket.problem).toMatchObject({ number: prb.number, workaround: '' });
    expect(ticket).not.toHaveProperty('problemId');
    const { body: theirs } = await get(`/tickets/${inc}`, requester.cookie).expect(200);
    expect(theirs.problem).toBeNull();
    const { body: list } = await get(`/problems?state=open&q=${prb.number}`).expect(200);
    expect(list.items[0]).toMatchObject({ number: prb.number, incidentCount: 1, openIncidentCount: 1 });
  });

  it('links and unlinks from either side, one problem per incident', async () => {
    const [inc, first, second] = [await incident(), await problem(), await problem({ title: 'Disk is full' })];
    await post(`/problems/${first.number}/incidents`, { incident: inc }).expect(200);
    await http().put(`/api/tickets/${inc}/problem`).set('Cookie', agent.cookie).send({ problem: second.number }).expect(200);
    expect((await get(`/problems/${first.number}`)).body.incidents).toEqual([]);
    const { body: moved } = await get(`/problems/${second.number}`).expect(200);
    expect(moved.incidents).toHaveLength(1);
    await http().delete(`/api/problems/${second.number}/incidents/${inc}`).set('Cookie', agent.cookie).expect(200);
    expect((await get(`/tickets/${inc}`)).body.problem).toBeNull();
    const { body: log } = await get(`/tickets/${inc}/activity`).expect(200);
    expect(log.filter((a: { action: string }) => a.action.startsWith('problem_')).map((a: { action: string }) => a.action)).toEqual(['problem_linked', 'problem_linked', 'problem_unlinked']);

    const { body: theirs } = await get(`/tickets/${inc}/activity`, requester.cookie).expect(200);
    expect(theirs.some((a: { action: string }) => a.action.startsWith('problem_'))).toBe(false);

    const { body: req } = await post('/tickets', { type: 'service_request', title: 'A new mouse' }, requester.cookie).expect(201);
    await post(`/problems/${first.number}/incidents`, { incident: req.number }).expect(400);
  });

  it('files the workaround of a known error as one draft article, linked both ways', async () => {
    const prb = await problem();
    await post(`/problems/${prb.number}/transitions`, { to: 'known_error', note: 'x' }).expect(400);
    const { body: started } = await post(`/problems/${prb.number}/transitions`, { to: 'investigating' }).expect(200);
    expect(started.assignee).toMatchObject({ id: agent.id });
    await post(`/problems/${prb.number}/transitions`, { to: 'known_error' }).expect(400);
    const { body: known } = await post(`/problems/${prb.number}/transitions`, { to: 'known_error', note: 'Use webmail until it is fixed.' }).expect(200);
    expect(known).toMatchObject({ status: 'known_error', workaround: 'Use webmail until it is fixed.', article: { status: 'draft' } });
    const { body: article } = await get(`/kb/articles/${known.article.slug}`).expect(200);
    expect(article.body).toContain('Use webmail');
    expect(article.problem).toMatchObject({ number: prb.number });

    // Going back and forth keeps the one article, and a known error keeps its workaround.
    await http().patch(`/api/problems/${prb.number}`).set('Cookie', agent.cookie).send({ workaround: '' }).expect(400);
    await post(`/problems/${prb.number}/transitions`, { to: 'investigating', note: 'It came back' }).expect(200);
    const { body: again } = await post(`/problems/${prb.number}/transitions`, { to: 'known_error' }).expect(200);
    expect(again.article.id).toBe(known.article.id);
  });

  it('resolves its open incidents with it, and says which could not be', async () => {
    const [plain, held] = [await incident(), await incident('Calendar is empty')];
    const prb = await problem({ incidents: [plain, held] });
    await http().patch(`/api/tickets/${held}`).set('Cookie', agent.cookie).send({ assignedGroupId: deskId }).expect(200);
    await post(`/tickets/${held}/subtasks`, { title: 'Rebuild the index', assignedGroupId: deskId }).expect(201);
    await post(`/problems/${prb.number}/transitions`, { to: 'investigating' }).expect(200);
    const { body } = await post(`/problems/${prb.number}/transitions`, { to: 'resolved', note: 'Added memory', resolveIncidents: true }).expect(200);
    expect(body.status).toBe('resolved');
    expect(body.incidentResults).toMatchObject({ resolved: [plain], left: [{ number: held, reason: expect.stringContaining('TASK') }] });
    const { body: ticket } = await get(`/tickets/${plain}`).expect(200);
    expect(ticket).toMatchObject({ status: 'resolved', resolutionNote: 'Added memory' });
    expect(ticket.slas.every((s: { state: string }) => s.state !== 'on_track')).toBe(true);
    expect((await get(`/tickets/${held}`)).body.status).not.toBe('resolved');

    await post(`/problems/${prb.number}/transitions`, { to: 'closed' }).expect(200);
    await http().patch(`/api/problems/${prb.number}`).set('Cookie', agent.cookie).send({ title: 'Changed' }).expect(400);
  });

  it('keeps problems from requesters', async () => {
    const prb = await problem();
    await get('/problems', requester.cookie).expect(403);
    await get(`/problems/${prb.number}`, requester.cookie).expect(404);
    await post('/problems', { title: 'My own problem' }, requester.cookie).expect(403);
  });

  it('exports and imports problems, and finds them in search', async () => {
    const prb = await problem({ title: 'Printer queue jams' });
    const { text } = await get(`/export/problems?format=csv&q=${prb.number}`).expect(200);
    expect(text).toContain('Root cause');
    expect(text).toContain('Printer queue jams');
    const content = `number,title,workaround,priority\n${prb.number},Printer queue jams,Restart the spooler,P1\n,Scanner never wakes,,2`;
    const { body: done } = await post('/import/problems', { format: 'csv', content, match: 'key', dryRun: false }).expect(200);
    expect(done.counts).toEqual({ created: 1, updated: 1, unchanged: 0, failed: 0 });
    expect((await get(`/problems/${prb.number}`)).body).toMatchObject({ workaround: 'Restart the spooler', priority: 'P1' });
    const { body: again } = await post('/import/problems', { format: 'csv', content: content.split('\n').slice(0, 2).join('\n'), match: 'key' }).expect(200);
    expect(again.counts.unchanged).toBe(1);

    const { body: found } = await get(`/search?q=${prb.number}&limit=5`).expect(200);
    expect(found.exact).toMatchObject({ table: 'problems', url: `/problems/${prb.number}` });
  });
});
