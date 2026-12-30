import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { InMemoryDisk } from '@nestjs/storage';
import { FakeModel } from '@nestjs/ai/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ModelFactory } from '../src/assistant/model-factory.js';
import { AgentSessionsService } from '../src/agent-sessions/agent-sessions.service.js';
import { createApp, createUser, signInAdmin, type TestUser } from './helpers.js';

/** The smallest valid PNG: one transparent pixel. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/** One MCP JSON-RPC call over Streamable HTTP; the answer comes as JSON or as one SSE event. */
async function mcp(app: INestApplication<App>, token: string | null, method: string, params: object = {}) {
  let call = request(app.getHttpServer())
    .post('/api/mcp')
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .set('MCP-Protocol-Version', '2025-06-18');
  if (token) call = call.set('Authorization', `Bearer ${token}`);
  const res = await call.send({ jsonrpc: '2.0', id: 1, method, params });
  const text = res.text ?? '';
  const data = res.headers['content-type']?.includes('text/event-stream')
    ? JSON.parse(text.split('\n').find((l) => l.startsWith('data:'))!.slice(5))
    : res.body;
  return { status: res.status, data };
}

describe('Branding, access tokens, MCP and AI agents (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  const model = new FakeModel();
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    app = await createApp(new InMemoryDisk(), (b) => b.overrideProvider(ModelFactory).useValue({ create: () => model }));
    admin = await signInAdmin(app);
    requester = await createUser(app, admin);
  });

  afterAll(() => app?.close());

  describe('branding', () => {
    afterAll(() => http().patch('/api/organisation').set('Cookie', admin).send({ brandName: null, showFlowdesk: true }));

    it('lets admins name the brand and hide FlowDesk', async () => {
      const res = await http().patch('/api/organisation').set('Cookie', admin).send({ brandName: 'Acme IT', showFlowdesk: false }).expect(200);
      expect(res.body).toMatchObject({ brandName: 'Acme IT', showFlowdesk: false, logoUrl: null });
      // Everyone in the workspace reads it, for the header.
      const seen = await http().get('/api/organisation').set('Cookie', requester.cookie).expect(200);
      expect(seen.body).toMatchObject({ brandName: 'Acme IT', showFlowdesk: false });
      await http().patch('/api/organisation').set('Cookie', requester.cookie).send({ brandName: 'Mine' }).expect(403);
    });

    it('takes a logo from admins only, checked from its bytes, and serves it', async () => {
      await http().put('/api/organisation/logo').set('Cookie', requester.cookie).attach('logo', PNG, 'logo.png').expect(403);
      await http()
        .put('/api/organisation/logo')
        .set('Cookie', admin)
        .attach('logo', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'logo.png')
        .expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
      const res = await http().put('/api/organisation/logo').set('Cookie', admin).attach('logo', PNG, 'logo.png').expect(200);
      expect(res.body.logoUrl).toMatch(/^\/api\/organisation\/logo\?v=\d+$/);
      const logo = await http().get('/api/organisation/logo').set('Cookie', requester.cookie).expect(200);
      expect(logo.headers['content-type']).toContain('image/png');
      await http().get('/api/organisation/logo').expect(401);
      const removed = await http().delete('/api/organisation/logo').set('Cookie', admin).expect(200);
      expect(removed.body.logoUrl).toBeNull();
      await http().get('/api/organisation/logo').set('Cookie', admin).expect(404);
    });
  });

  describe('access tokens and the MCP server', () => {
    let readToken: string;
    let writeToken: string;

    it('makes tokens shown once, listed without their secret', async () => {
      const read = await http().post('/api/tokens').set('Cookie', requester.cookie).send({ name: 'Claude Desktop' }).expect(201);
      expect(read.body).toMatchObject({ name: 'Claude Desktop', access: 'read', token: expect.stringMatching(/^fd_/) });
      readToken = read.body.token;
      const write = await http().post('/api/tokens').set('Cookie', requester.cookie).send({ name: 'ChatGPT', access: 'write', expiresInDays: 7 }).expect(201);
      writeToken = write.body.token;
      const list = await http().get('/api/tokens').set('Cookie', requester.cookie).expect(200);
      expect(list.body.mcpUrl).toMatch(/\/api\/mcp$/);
      expect(list.body.tokens).toHaveLength(2);
      expect(JSON.stringify(list.body)).not.toContain(readToken.split('_').at(-1));
      // Nobody else sees them.
      const others = await http().get('/api/tokens').set('Cookie', admin).expect(200);
      expect(others.body.tokens.map((t: { name: string }) => t.name)).not.toContain('Claude Desktop');
    });

    it('opens the MCP server and nothing else', async () => {
      await http().get('/api/tickets').set('Authorization', `Bearer ${readToken}`).expect(401);
      expect((await mcp(app, null, 'tools/list')).status).toBe(401);
      expect((await mcp(app, 'fd_nope_nope', 'tools/list')).status).toBe(401);
      // The session cookie doesn't open it either: a web page can't drive it for someone.
      const cookieOnly = await http()
        .post('/api/mcp')
        .set('Cookie', requester.cookie)
        .set('Accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
      expect(cookieOnly.status).toBe(401);
    });

    it('lists the tools and runs them as the token’s person', async () => {
      const list = await mcp(app, readToken, 'tools/list');
      expect(list.status).toBe(200);
      expect(list.data.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(
        ['add_comment', 'change_status', 'create_ticket', 'get_ticket', 'list_tickets', 'read_article', 'search_articles'].sort(),
      );
      const search = await mcp(app, readToken, 'tools/call', { name: 'search_articles', arguments: { query: 'password' } });
      expect(search.data.result.isError).toBeFalsy();
    });

    it('refuses changes over a read-only token, and makes them over a write token', async () => {
      const refused = await mcp(app, readToken, 'tools/call', { name: 'create_ticket', arguments: { type: 'incident', title: 'Printer jams on floor 2' } });
      expect(refused.data.result.isError).toBe(true);

      const made = await mcp(app, writeToken, 'tools/call', { name: 'create_ticket', arguments: { type: 'incident', title: 'Printer jams on floor 2' } });
      expect(made.data.result.isError).toBeFalsy();
      const number = (made.data.result.structuredContent ?? JSON.parse(made.data.result.content[0].text)).number as string;
      expect(number).toMatch(/^INC\d+$/);
      const ticket = await http().get(`/api/tickets/${number}`).set('Cookie', requester.cookie).expect(200);
      expect(ticket.body.requester.id).toBe(requester.id);

      const mine = await mcp(app, readToken, 'tools/call', { name: 'list_tickets', arguments: {} });
      expect(JSON.stringify(mine.data.result)).toContain(number);
    });

    it('stops a revoked token', async () => {
      const { body } = await http().get('/api/tokens').set('Cookie', requester.cookie).expect(200);
      const id = body.tokens.find((t: { name: string }) => t.name === 'Claude Desktop').id;
      await http().delete(`/api/tokens/${id}`).set('Cookie', admin).expect(404);
      await http().delete(`/api/tokens/${id}`).set('Cookie', requester.cookie).expect(204);
      expect((await mcp(app, readToken, 'tools/list')).status).toBe(401);
    });
  });

  describe('AI agents', () => {
    let agentId: string;
    let staffOnlyId: string;

    it('are added by admins, with the key never sent back', async () => {
      const body = {
        name: 'Ask IT',
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
        apiKey: 'sk-ant-test-1234567890abcd',
        tools: ['search_articles', 'create_ticket'],
        chat: 'everyone',
      };
      await http().post('/api/agents').set('Cookie', requester.cookie).send(body).expect(403);
      const res = await http().post('/api/agents').set('Cookie', admin).send(body).expect(201);
      expect(res.body).toMatchObject({ name: 'Ask IT', apiKeyHint: '…abcd', enabled: true });
      expect(JSON.stringify(res.body)).not.toContain('sk-ant-test');
      agentId = res.body.id;
      const staff = await http()
        .post('/api/agents')
        .set('Cookie', admin)
        .send({ ...body, name: 'Desk helper', provider: 'openai', model: 'gpt-5', chat: 'staff' })
        .expect(201);
      staffOnlyId = staff.body.id;
      await http().get('/api/agents').set('Cookie', requester.cookie).expect(403);
    });

    it('shows people only the assistants meant for them', async () => {
      const mine = await http().get('/api/agents/available').set('Cookie', requester.cookie).expect(200);
      expect(mine.body.map((a: { name: string }) => a.name)).toEqual(['Ask IT']);
      await http()
        .post(`/api/agents/${staffOnlyId}/chat`)
        .set('Cookie', requester.cookie)
        .send({ messages: [{ role: 'user', content: 'hi' }] })
        .expect(404);
    });

    it('chats, calling only its tools, and changes something only when its person clicks', async () => {
      model.reply(
        { toolCalls: [{ name: 'create_ticket', input: { type: 'incident', title: 'VPN drops every hour' } }] },
        (call) => `Done: ${JSON.stringify(call.toolResults[0]?.output)}`,
      );
      const res = await http()
        .post(`/api/agents/${agentId}/chat`)
        .set('Cookie', requester.cookie)
        .send({ messages: [{ role: 'user', content: 'My VPN keeps dropping, please raise it' }] })
        .expect(200);
      expect(model.lastCall?.tools.sort()).toEqual(['create_ticket', 'search_articles']);
      expect(model.lastCall?.instructions).toContain(requester.name);
      expect(res.body.actions).toEqual([]);
      expect(res.body.reply).toContain('waitingForPerson');
      const [proposal, ...more] = res.body.proposals;
      expect(more).toEqual([]);
      expect(proposal).toMatchObject({ tool: 'create_ticket', input: { type: 'incident', title: 'VPN drops every hour' } });
      const before = await http().get('/api/tickets?requester=me&q=VPN%20drops%20every').set('Cookie', requester.cookie).expect(200);
      expect(before.body.total).toBe(0);
      const act = (body: object, cookie = requester.cookie) => http().post(`/api/agents/${agentId}/actions`).set('Cookie', cookie).send(body);
      await act({ tool: 'create_ticket', input: { type: 'incident', title: 'x' } }).expect(400);
      // A tool this agent wasn't given.
      await act({ tool: 'add_comment', input: { ref: 'INC0001001', body: 'hi' } }).expect(403);
      const done = await act({ tool: proposal.tool, input: proposal.input, sessionId: res.body.sessionId }).expect(200);
      expect(done.body.sessionId).toBe(res.body.sessionId);
      const number = /INC\d+/.exec(done.body.reply)?.[0];
      expect(number).toBeDefined();
      const ticket = await http().get(`/api/tickets/${number}`).set('Cookie', requester.cookie).expect(200);
      expect(ticket.body.requester.id).toBe(requester.id);
    });

    it('says plainly when the provider fails', async () => {
      // Not a provider HTTP error, so it isn't retried: one answer is used.
      model.reply(new Error('Overloaded'));
      const res = await http()
        .post(`/api/agents/${agentId}/chat`)
        .set('Cookie', requester.cookie)
        .send({ messages: [{ role: 'user', content: 'hello' }] })
        .expect(502);
      expect(res.body.message).toContain("Ask IT couldn't answer");
    });

    it('records each session: who, which agent, where, every message, its tools and tickets', async () => {
      model.reply(
        { toolCalls: [{ name: 'create_ticket', input: { type: 'incident', title: 'Printer jams on every page' } }] },
        'Check it and click.',
      );
      const first = await http()
        .post(`/api/agents/${agentId}/chat`)
        .set('Cookie', requester.cookie)
        .send({ messages: [{ role: 'user', content: 'The printer jams, raise it please' }], page: '/portal' })
        .expect(200);
      expect(first.body.sessionId).toEqual(expect.any(String));
      const { tool, input } = first.body.proposals[0];
      const acted = await http().post(`/api/agents/${agentId}/actions`).set('Cookie', requester.cookie).send({ tool, input, sessionId: first.body.sessionId }).expect(200);
      model.reply('Anything else?');
      const second = await http()
        .post(`/api/agents/${agentId}/chat`)
        .set('Cookie', requester.cookie)
        .send({
          messages: [
            { role: 'user', content: 'The printer jams, raise it please' },
            { role: 'assistant', content: first.body.reply },
            { role: 'user', content: 'Thanks' },
          ],
          sessionId: first.body.sessionId,
        })
        .expect(200);
      expect(second.body.sessionId).toBe(first.body.sessionId);

      // Only admins read them.
      await http().get('/api/agent-sessions').set('Cookie', requester.cookie).expect(403);
      const list = await http().get('/api/agent-sessions').set('Cookie', admin).expect(200);
      const row = list.body.find((s: { id: string }) => s.id === first.body.sessionId);
      const number = /INC\d+/.exec(acted.body.reply)![0];
      expect(row).toMatchObject({ userId: requester.id, agentName: 'Ask IT', surface: 'desk', page: '/portal', messageCount: 6, toolCalls: 2, tickets: [number], endedAt: null });
      const { body: session } = await http().get(`/api/agent-sessions/${first.body.sessionId}`).set('Cookie', admin).expect(200);
      expect(session.messages.map((m: { role: string; content: string }) => [m.role, m.content])).toEqual([
        ['user', 'The printer jams, raise it please'],
        ['assistant', 'Check it and click.'],
        ['user', 'Yes, do it.'],
        ['assistant', acted.body.reply],
        ['user', 'Thanks'],
        ['assistant', 'Anything else?'],
      ]);
      expect(session.messages[1].tools).toMatchObject([{ tool: 'create_ticket', label: 'Suggested: Raise incidents and requests' }]);
      expect(session.messages[3].tools).toEqual([{ tool: 'create_ticket', label: 'Raise incidents and requests', input: expect.objectContaining({ title: 'Printer jams on every page' }), ok: true }]);

      // Someone else can't add to it or end it: their message starts a session of their own.
      model.reply('Hi');
      const mine = await http()
        .post(`/api/agents/${agentId}/chat`)
        .set('Cookie', admin)
        .send({ messages: [{ role: 'user', content: 'hello' }], sessionId: first.body.sessionId })
        .expect(200);
      expect(mine.body.sessionId).not.toBe(first.body.sessionId);

      // Ending it closes it; the next message starts a new one.
      await http().post(`/api/agent-sessions/${first.body.sessionId}/end`).set('Cookie', requester.cookie).expect(204);
      const { body: ended } = await http().get(`/api/agent-sessions/${first.body.sessionId}`).set('Cookie', admin).expect(200);
      expect(ended.endedAt).not.toBeNull();
      model.reply('Back again');
      const third = await http()
        .post(`/api/agents/${agentId}/chat`)
        .set('Cookie', requester.cookie)
        .send({ messages: [{ role: 'user', content: 'hello again' }], sessionId: first.body.sessionId })
        .expect(200);
      expect(third.body.sessionId).not.toBe(first.body.sessionId);
    });

    it('records answers that failed', async () => {
      model.reply(new Error('Overloaded'));
      const failed = await http().post(`/api/agents/${agentId}/chat`).set('Cookie', requester.cookie).send({ messages: [{ role: 'user', content: 'are you there?' }] }).expect(502);
      expect(failed.body.sessionId).toEqual(expect.any(String));
      const { body: session } = await http().get(`/api/agent-sessions/${failed.body.sessionId}`).set('Cookie', admin).expect(200);
      expect(session.messages[1]).toMatchObject({ role: 'assistant', failed: true });
    });

    it('deletes sessions 90 days after they started, and ends idle ones', async () => {
      const sessions = app.get(AgentSessionsService);
      model.reply('Hello');
      const res = await http().post(`/api/agents/${agentId}/chat`).set('Cookie', requester.cookie).send({ messages: [{ role: 'user', content: 'hi' }] }).expect(200);
      const day = 24 * 60 * 60 * 1000;
      await sessions.prune(new Date(Date.now() + 2 * 60 * 60 * 1000));
      const { body: idle } = await http().get(`/api/agent-sessions/${res.body.sessionId}`).set('Cookie', admin).expect(200);
      expect(idle.endedAt).toBe(idle.lastActivityAt);
      await sessions.prune(new Date(Date.now() + 89 * day));
      await http().get(`/api/agent-sessions/${res.body.sessionId}`).set('Cookie', admin).expect(200);
      await sessions.prune(new Date(Date.now() + 91 * day));
      await http().get(`/api/agent-sessions/${res.body.sessionId}`).set('Cookie', admin).expect(404);
    });

    it('power the portal Virtual Agent, which is guided until an admin picks one', async () => {
      // The test database outlives a run: start from the defaults.
      await http().patch('/api/virtual-agent').set('Cookie', admin).send({ enabled: true, name: 'AgentDesk', greeting: '', agentId: null }).expect(200);
      const guided = await http().get('/api/virtual-agent').set('Cookie', requester.cookie).expect(200);
      expect(guided.body).toMatchObject({ enabled: true, name: 'AgentDesk', ai: null });
      await http().patch('/api/virtual-agent').set('Cookie', requester.cookie).send({ agentId: staffOnlyId }).expect(403);

      // A staff-only agent answers requesters only as the Virtual Agent, under its name.
      const set = await http().patch('/api/virtual-agent').set('Cookie', admin).send({ agentId: staffOnlyId, name: 'Help bot' }).expect(200);
      expect(set.body).toMatchObject({ name: 'Help bot', ai: { id: staffOnlyId, name: 'Desk helper' } });
      const say = { messages: [{ role: 'user', content: 'hi' }] };
      await http().post(`/api/agents/${staffOnlyId}/chat`).set('Cookie', requester.cookie).send(say).expect(404);
      model.reply('Hello from the Virtual Agent');
      const res = await http()
        .post(`/api/agents/${staffOnlyId}/chat`)
        .set('Cookie', requester.cookie)
        .send({ ...say, via: 'virtual-agent' })
        .expect(200);
      expect(res.body.reply).toBe('Hello from the Virtual Agent');
      expect(model.lastCall?.instructions).toContain('You are Help bot');
      // Its session is the portal's, under AgentDesk's name.
      const { body: session } = await http().get(`/api/agent-sessions/${res.body.sessionId}`).set('Cookie', admin).expect(200);
      expect(session).toMatchObject({ surface: 'portal', agentName: 'Help bot', agentId: staffOnlyId });

      // Turned off, it no longer speaks for that agent.
      await http().patch('/api/virtual-agent').set('Cookie', admin).send({ enabled: false }).expect(200);
      await http().post(`/api/agents/${staffOnlyId}/chat`).set('Cookie', requester.cookie).send({ ...say, via: 'virtual-agent' }).expect(404);
      await http().patch('/api/virtual-agent').set('Cookie', admin).send({ enabled: true, name: 'AgentDesk' }).expect(200);
    });

    it('are switched off and removed by admins', async () => {
      await http().patch(`/api/agents/${agentId}`).set('Cookie', admin).send({ enabled: false }).expect(200);
      const mine = await http().get('/api/agents/available').set('Cookie', requester.cookie).expect(200);
      expect(mine.body).toEqual([]);
      await http().delete(`/api/agents/${agentId}`).set('Cookie', admin).expect(204);
      await http().delete(`/api/agents/${staffOnlyId}`).set('Cookie', admin).expect(204);
      // Removing the Virtual Agent's AI leaves it guided.
      const va = await http().get('/api/virtual-agent').set('Cookie', requester.cookie).expect(200);
      expect(va.body).toMatchObject({ agentId: null, ai: null });
    });
  });
});
