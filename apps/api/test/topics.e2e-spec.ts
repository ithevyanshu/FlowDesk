import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { InMemoryDisk } from '@nestjs/storage';
import { FakeModel } from '@nestjs/ai/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ModelFactory } from '../src/assistant/model-factory.js';
import { createApp, createUser, signInAdmin, type TestUser } from './helpers.js';

const at = (x: number, y = 0) => ({ x, y });

/**
 * "Something's wrong": a choice, then either an article search or a typed description, a branch
 * on "urgent", an incident, a comment on it, and a goodbye that names it.
 */
const flow = {
  nodes: [
    { id: 'start', type: 'start', position: at(0), data: {} },
    { id: 'kind', type: 'ask', position: at(1), data: { question: 'Hi {user_first_name}, what is it about?', variable: 'kind', choices: ['Printer', 'Something else'] } },
    { id: 'search', type: 'search_articles', position: at(2), data: { query: 'printer' } },
    { id: 'details', type: 'ask', position: at(2, 1), data: { question: 'Tell me more', variable: 'details', choices: [] } },
    { id: 'urgent', type: 'condition', position: at(3, 1), data: { variable: 'details', operator: 'contains', value: 'urgent' } },
    { id: 'p2', type: 'create_incident', position: at(4, 1), data: { title: 'Urgent: {details}', description: 'From a topic', priority: 'P2', variable: 'ticket' } },
    { id: 'p3', type: 'create_incident', position: at(4, 2), data: { title: '{details}', variable: 'ticket' } },
    { id: 'note', type: 'update_ticket', position: at(5, 1), data: { ref: '{ticket}', action: 'comment', value: 'Raised by {user_first_name} with a topic' } },
    { id: 'bye', type: 'end', position: at(6, 1), data: { text: 'Done: {ticket}' } },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'kind' },
    { id: 'e2', source: 'kind', sourceHandle: 'choice-0', target: 'search' },
    { id: 'e3', source: 'kind', sourceHandle: 'choice-1', target: 'details' },
    { id: 'e4', source: 'details', sourceHandle: 'next', target: 'urgent' },
    { id: 'e5', source: 'urgent', sourceHandle: 'yes', target: 'p2' },
    { id: 'e6', source: 'urgent', sourceHandle: 'no', target: 'p3' },
    { id: 'e7', source: 'p2', target: 'note' },
    { id: 'e8', source: 'p3', target: 'note' },
    { id: 'e9', source: 'note', target: 'bye' },
  ],
};

describe('Topics (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let topicId: string;
  const model = new FakeModel();
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    app = await createApp(new InMemoryDisk(), (b) => b.overrideProvider(ModelFactory).useValue({ create: () => model }));
    admin = await signInAdmin(app);
    requester = await createUser(app, admin);
  });

  afterAll(() => app?.close());

  it('are designed by admins only, with the flow checked', async () => {
    const topic = { name: 'Something’s wrong', keywords: ['Broken', 'not working'], audience: 'portal', flow };
    await http().post('/api/topics').set('Cookie', requester.cookie).send(topic).expect(403);
    await http().get('/api/topics').set('Cookie', requester.cookie).expect(403);

    const twoStarts = { ...flow, nodes: [...flow.nodes, { id: 'start2', type: 'start', position: at(9), data: {} }] };
    await http().post('/api/topics').set('Cookie', admin).send({ ...topic, flow: twoStarts }).expect(400);
    const wrongWayOut = { ...flow, edges: [...flow.edges.slice(1), { id: 'x', source: 'kind', sourceHandle: 'next', target: 'search' }] };
    await http().post('/api/topics').set('Cookie', admin).send({ ...topic, flow: wrongWayOut }).expect(400);
    const noVariable = { ...flow, nodes: flow.nodes.map((n) => (n.id === 'details' ? { ...n, data: { question: 'Tell me more' } } : n)) };
    await http().post('/api/topics').set('Cookie', admin).send({ ...topic, flow: noVariable }).expect(400);

    const res = await http().post('/api/topics').set('Cookie', admin).send(topic).expect(201);
    expect(res.body).toMatchObject({ name: 'Something’s wrong', keywords: ['broken', 'not working'], enabled: false, audience: 'portal' });
    // An arrow with no named way out is stored as "next".
    expect(res.body.flow.edges[0].sourceHandle).toBe('next');
    topicId = res.body.id;
  });

  it('are offered where their audience is, once switched on', async () => {
    const portal = () => http().get('/api/topics/available?where=portal').set('Cookie', requester.cookie).expect(200);
    expect((await portal()).body.map((t: { id: string }) => t.id)).not.toContain(topicId);
    // Off: only admins can try it.
    await http().post(`/api/topics/${topicId}/run`).set('Cookie', requester.cookie).send({ where: 'portal' }).expect(404);
    const preview = await http().post(`/api/topics/${topicId}/run`).set('Cookie', admin).send({ where: 'portal' }).expect(200);
    expect(preview.body.ask.choices).toEqual(['Printer', 'Something else']);

    await http().patch(`/api/topics/${topicId}`).set('Cookie', admin).send({ enabled: true }).expect(200);
    expect((await portal()).body).toEqual(expect.arrayContaining([expect.objectContaining({ id: topicId, keywords: ['broken', 'not working'] })]));
    // A portal topic isn't the desk's, and requesters have no desk.
    const desk = await http().get('/api/topics/available?where=desk').set('Cookie', admin).expect(200);
    expect(desk.body.map((t: { id: string }) => t.id)).not.toContain(topicId);
    await http().patch(`/api/topics/${topicId}`).set('Cookie', admin).send({ audience: 'both' }).expect(200);
    expect((await http().get('/api/topics/available?where=desk').set('Cookie', requester.cookie).expect(200)).body).toEqual([]);
    await http().post(`/api/topics/${topicId}/run`).set('Cookie', requester.cookie).send({ where: 'desk' }).expect(404);
  });

  it('run as the person: asks, branches, raises an incident and comments on it', async () => {
    const run = (body: object) => http().post(`/api/topics/${topicId}/run`).set('Cookie', requester.cookie).send({ where: 'portal', ...body }).expect(200);
    const first = await run({});
    expect(first.body).toMatchObject({ done: false, ask: { question: expect.stringMatching(/^Hi \w+, what is it about\?$/), choices: ['Printer', 'Something else'] } });

    const wrong = await run({ state: first.body.state, answer: 'Coffee' });
    expect(wrong.body.messages[0].text).toBe('Pick one of the choices.');
    const second = await run({ state: first.body.state, answer: 'something ELSE' });
    expect(second.body.ask).toEqual({ question: 'Tell me more', choices: [] });

    const last = await run({ state: second.body.state, answer: 'Laptop dead, urgent' });
    expect(last.body.done).toBe(true);
    const number = last.body.messages[0].links[0].ref;
    expect(number).toMatch(/^INC\d{7}$/);
    expect(last.body.messages.map((m: { text: string }) => m.text)).toEqual([`Raised ${number}.`, `Added your message to ${number}.`, `Done: ${number}`]);

    const ticket = await http().get(`/api/tickets/${number}`).set('Cookie', requester.cookie).expect(200);
    expect(ticket.body).toMatchObject({ title: 'Urgent: Laptop dead, urgent', priority: 'P2' });
    const comments = await http().get(`/api/tickets/${number}/comments`).set('Cookie', requester.cookie).expect(200);
    expect(JSON.stringify(comments.body)).toContain('with a topic');
  });

  it('only take back the state they handed out: no edits, jumps, or another person’s run', async () => {
    const url = `/api/topics/${topicId}/run`;
    const first = await http().post(url).set('Cookie', requester.cookie).send({ where: 'portal' }).expect(200);
    const state = first.body.state;
    const send = (cookie: string, body: object) => http().post(url).set('Cookie', cookie).send({ where: 'portal', ...body });

    // Claiming to be someone else in what the topic writes.
    await send(requester.cookie, { state: { ...state, vars: { ...state.vars, user_name: 'Asha Rao', user_email: 'ceo@example.com' } }, answer: 'Printer' }).expect(400);
    // Jumping past the branch to a later question.
    await send(requester.cookie, { state: { ...state, at: 'details' }, answer: 'urgent' }).expect(400);
    // An unsigned state.
    await send(requester.cookie, { state: { at: 'details', vars: {} }, answer: 'urgent' }).expect(400);
    // Someone else's run.
    await send(admin, { state, answer: 'Printer' }).expect(400);
    // The real one still works.
    await send(requester.cookie, { state, answer: 'Printer' }).expect(200);
  });

  it('stop a run that would write too many records in one go', async () => {
    const loop = {
      name: 'Runaway loop',
      enabled: true,
      flow: {
        nodes: [
          { id: 's', type: 'start', position: at(0), data: {} },
          { id: 'c', type: 'create_incident', position: at(1), data: { title: 'Loop {user_first_name}' } },
          { id: 'm', type: 'message', position: at(2), data: { text: 'again' } },
        ],
        edges: [
          { id: 'e1', source: 's', target: 'c' },
          { id: 'e2', source: 'c', target: 'm' },
          { id: 'e3', source: 'm', target: 'c' },
        ],
      },
    };
    const created = await http().post('/api/topics').set('Cookie', admin).send(loop).expect(201);
    const res = await http().post(`/api/topics/${created.body.id}/run`).set('Cookie', requester.cookie).send({ where: 'portal' }).expect(200);
    const raised = res.body.messages.filter((m: { text: string }) => m.text.startsWith('Raised'));
    expect(raised).toHaveLength(5);
    expect(res.body.messages.at(-1)).toMatchObject({ failed: true });
    await http().delete(`/api/topics/${created.body.id}`).set('Cookie', admin).expect(204);
  });

  it('refuse a stale or forged state, and say plainly when a block is not allowed', async () => {
    await http()
      .post(`/api/topics/${topicId}/run`)
      .set('Cookie', requester.cookie)
      .send({ where: 'portal', state: { at: 'p2', vars: {} }, answer: 'x' })
      .expect(400);

    const article = {
      name: 'Write it up',
      enabled: true,
      flow: {
        nodes: [
          { id: 's', type: 'start', position: at(0), data: {} },
          { id: 'a', type: 'create_article', position: at(1), data: { title: 'How to fix it', body: 'A body that is long enough to save.' } },
        ],
        edges: [{ id: 'e', source: 's', target: 'a' }],
      },
    };
    const created = await http().post('/api/topics').set('Cookie', admin).send(article).expect(201);
    const res = await http().post(`/api/topics/${created.body.id}/run`).set('Cookie', requester.cookie).send({ where: 'portal' }).expect(200);
    expect(res.body.messages).toEqual([expect.objectContaining({ failed: true, text: expect.stringContaining('access doesn’t include writing articles') })]);
    const byAdmin = await http().post(`/api/topics/${created.body.id}/run`).set('Cookie', admin).send({ where: 'desk' }).expect(200);
    expect(byAdmin.body.messages[0]).toMatchObject({ text: 'Saved a draft article.', links: [{ kind: 'article', label: 'How to fix it' }] });
    await http().delete(`/api/topics/${created.body.id}`).set('Cookie', admin).expect(204);
  });

  it('are offered to AI agents, which mark the one that fits', async () => {
    const agent = await http()
      .post('/api/agents')
      .set('Cookie', admin)
      .send({ name: 'Topic picker', provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: 'sk-ant-test-0000000000', tools: [], chat: 'everyone' })
      .expect(201);
    await http().patch('/api/virtual-agent').set('Cookie', admin).send({ enabled: true, agentId: agent.body.id }).expect(200);
    model.reply(`I can walk you through it. [[topic:${topicId}]]`);
    const res = await http()
      .post(`/api/agents/${agent.body.id}/chat`)
      .set('Cookie', requester.cookie)
      .send({ messages: [{ role: 'user', content: 'my laptop is broken' }], via: 'virtual-agent' })
      .expect(200);
    expect(res.body.reply).toContain(`[[topic:${topicId}]]`);
    expect(model.lastCall?.instructions).toContain(`Something’s wrong [[topic:${topicId}]]`);
    await http().delete(`/api/agents/${agent.body.id}`).set('Cookie', admin).expect(204);
  });

  it('are removed by admins', async () => {
    await http().delete(`/api/topics/${topicId}`).set('Cookie', requester.cookie).expect(403);
    await http().delete(`/api/topics/${topicId}`).set('Cookie', admin).expect(204);
    await http().get(`/api/topics/${topicId}`).set('Cookie', admin).expect(404);
  });
});
