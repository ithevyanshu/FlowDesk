import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { RuleRunner } from '../src/notification-rules/rule-runner.service.js';
import { RestSender } from '../src/rest-requests/rest-sender.service.js';
import { createApp, createUser, signUp, type TestUser } from './helpers.js';

const KEY = 'their-secret-key-9f2';

/** Calls to another system's API: set up by admins, sent by hand or by a rule, with the answer shown and the key never. */
describe('REST requests (e2e)', () => {
  let app: INestApplication<App>;
  let db: Db;
  let sender: RestSender;
  let theirs: Server;
  let url: string;
  let admin: string;
  let other: string;
  let agent: TestUser;
  let answer: { status: number; headers: Record<string, string>; body: string };
  let heard: { method: string; url: string; headers: Record<string, string | undefined>; body: string }[] = [];
  const saved = { ...process.env };
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'put' | 'delete', path: string, body?: object, cookie = admin) => http()[method](`/api/${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie = admin) => http().get(`/api/${path}`).set('Cookie', cookie);
  const input = (over: object = {}) => ({ name: `API ${randomUUID().slice(0, 8)}`, url, auth: 'bearer', secret: KEY, headers: [{ name: 'X-Team', value: 'IT' }], ...over });
  const make = async (over: object = {}) => (await send('post', 'rest-requests', input(over)).expect(201)).body as { id: string; name: string; url: string };
  const method = (over: object = {}) => ({ name: 'Add a card', method: 'POST', path: '/cards/{{list}}', query: [{ name: 'q', value: '{{title}}' }], bodyType: 'json', body: '{"title":"{{title}}"}', ...over });
  const add = async (id: string, over: object = {}) => (await send('post', `rest-requests/${id}/methods`, method(over)).expect(201)).body as { id: string; words: string[] };
  const workspace = async () => {
    const run = randomUUID().slice(0, 8);
    const res = await signUp(app, { organisation: { name: `Rest ${run}`, kind: 'company' }, admin: { name: 'Rest Admin', email: `rest-${run}@example.com`, password: 'rest-password-123' } });
    return ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
  };

  beforeAll(async () => {
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    process.env.REST_PRIVATE_HOSTS = 'on';
    theirs = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        heard.push({ method: req.method!, url: req.url!, headers: req.headers as Record<string, string>, body });
        res.writeHead(answer.status, answer.headers).end(answer.body);
      });
    });
    await new Promise<void>((done) => theirs.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(theirs.address() as AddressInfo).port}/v1`;
    app = await createApp();
    db = app.get(getDrizzleToken());
    sender = app.get(RestSender);
    [admin, other] = [await workspace(), await workspace()];
    agent = await createUser(app, admin, ['agent']);
  });
  beforeEach(() => {
    process.env.REST_PRIVATE_HOSTS = 'on';
    answer = { status: 200, headers: { 'content-type': 'application/json' }, body: '{"ok":true}' };
    heard = [];
  });
  afterAll(async () => {
    process.env = saved;
    theirs?.close();
    await app?.close();
  });

  it('is for the workspace’s admins, and never gives the key back', async () => {
    const made = await make();
    const { id: m } = await add(made.id);
    const one = (await get(`rest-requests/${made.id}`).expect(200)).body;
    expect(one).toMatchObject({ hasSecret: true, auth: 'bearer', methods: [{ id: m, words: ['list', 'title'] }] });
    const all = [one, (await get('rest-requests').expect(200)).body, (await get('rest-requests/methods').expect(200)).body];
    expect(JSON.stringify(all)).not.toContain(KEY);
    expect(JSON.stringify(all)).not.toContain('secretEncrypted');
    for (const cookie of [agent.cookie]) {
      await get('rest-requests', cookie).expect(403);
      await send('post', 'rest-requests', input(), cookie).expect(403);
      await send('post', `rest-requests/${made.id}/methods/${m}/send`, {}, cookie).expect(403);
    }
    await get(`rest-requests/${made.id}`, other).expect(404);
    await send('put', `rest-requests/${made.id}`, input(), other).expect(404);
    await send('post', `rest-requests/${made.id}/methods`, method(), other).expect(404);
    await send('put', `rest-requests/${made.id}/methods/${m}`, method(), other).expect(404);
    await send('post', `rest-requests/${made.id}/methods/${m}/send`, {}, other).expect(404);
    await send('delete', `rest-requests/${made.id}/methods/${m}`, undefined, other).expect(404);
    await send('delete', `rest-requests/${made.id}`, undefined, other).expect(404);
    expect((await get('rest-requests/methods', other).expect(200)).body).toEqual([]);
    const rows = await db.execute(sql`select changes::text as c from audit_log where entity_type = 'rest_request'`);
    expect(JSON.stringify(rows.rows)).not.toContain(KEY);
  });

  it('sends a method with its words filled in, and shows the whole answer', async () => {
    const { id } = await make();
    const { id: m } = await add(id);
    answer = { status: 201, headers: { 'content-type': 'application/json', 'set-cookie': 'sid=theirs', 'x-echo': `Bearer ${KEY}` }, body: `{"id":7,"you":"${KEY}"}` };
    const { body } = await send('post', `rest-requests/${id}/methods/${m}/send`, { values: { list: 'a/b', title: 'Say "hi"' } }).expect(200);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ method: 'POST', url: '/v1/cards/a%2Fb?q=Say+%22hi%22', headers: { authorization: `Bearer ${KEY}`, 'x-team': 'IT', 'content-type': 'application/json' } });
    expect(JSON.parse(heard[0].body)).toEqual({ title: 'Say "hi"' });
    expect(body).toMatchObject({ ok: true, sent: { method: 'POST' }, answer: { status: 201, cut: false } });
    expect(body.answer.body).toContain('"id":7');
    expect(JSON.stringify(body)).not.toContain(KEY);
    expect(JSON.stringify(body)).not.toContain('sid=theirs');
    const { calls } = (await get(`rest-requests/${id}`).expect(200)).body;
    expect(calls).toMatchObject([{ method: 'Add a card', by: 'Rest Admin', state: 'answered', status: 201 }]);
  });

  it.each(['GET', 'PUT', 'PATCH', 'DELETE', 'HEAD'])('sends %s', async (verb) => {
    const { id } = await make();
    const { id: m } = await add(id, { method: verb, path: 'x', query: [], body: '{"a":1}' });
    const { body } = await send('post', `rest-requests/${id}/methods/${m}/send`).expect(200);
    expect(body).toMatchObject({ ok: true, answer: { status: 200 } });
    expect(heard[0]).toMatchObject({ method: verb, body: verb === 'GET' || verb === 'HEAD' ? '' : '{"a":1}' });
  });

  it('doesn’t follow a redirect, reads only so much, and keeps to public addresses', async () => {
    const { id } = await make();
    const { id: m } = await add(id, { method: 'GET', path: '', query: [], bodyType: 'none', body: '' });
    const go = async () => (await send('post', `rest-requests/${id}/methods/${m}/send`).expect(200)).body;
    answer = { status: 302, headers: { location: 'http://127.0.0.1:1/elsewhere' }, body: '' };
    expect(await go()).toMatchObject({ ok: true, answer: { status: 302 } });
    expect(heard).toHaveLength(1);
    answer = { status: 200, headers: { 'content-type': 'text/plain' }, body: 'x'.repeat(600 * 1024) };
    const big = await go();
    expect(big.answer).toMatchObject({ cut: true });
    expect(big.answer.body).toHaveLength(512 * 1024);
    answer = { status: 200, headers: { 'content-type': 'image/png' }, body: 'PNG' };
    expect((await go()).answer.body).toBeNull();
    heard = [];
    delete process.env.REST_PRIVATE_HOSTS;
    expect(await go()).toMatchObject({ ok: false, error: expect.stringContaining('private network') });
    expect(heard).toHaveLength(0);
  });

  it('asks for the key again before it goes anywhere else', async () => {
    const made = await make();
    const { secret: _, ...rest } = input({ name: made.name });
    await send('put', `rest-requests/${made.id}`, { ...rest, description: 'Same place' }).expect(200);
    await send('put', `rest-requests/${made.id}`, { ...rest, url: `${url}/more` }).expect(200);
    for (const change of [{ url: 'https://elsewhere.example.net/v1' }, { auth: 'header', authName: 'X-Key' }, { auth: 'basic', authName: 'me' }]) {
      const { body } = await send('put', `rest-requests/${made.id}`, { ...rest, ...change }).expect(400);
      expect(JSON.stringify(body)).toContain('again');
    }
    expect((await send('put', `rest-requests/${made.id}`, { ...rest, auth: 'none' }).expect(200)).body.hasSecret).toBe(false);
    await send('post', 'rest-requests', { ...rest, name: 'No key' }).expect(400);
  });

  it('refuses what can’t be sent, and says why', async () => {
    const { id, name } = await make();
    await send('post', 'rest-requests', input({ name: name.toUpperCase() })).expect(409);
    await send('post', 'rest-requests', input({ url: 'ftp://example.com' })).expect(400);
    await send('post', 'rest-requests', input({ url: 'https://me:pw@example.com' })).expect(400);
    await send('post', 'rest-requests', input({ headers: [{ name: 'Host', value: 'x' }] })).expect(400);
    for (const bad of [{ body: '{"a":' }, { method: 'TRACE' }, { path: 'a?b=1' }, { headers: [{ name: 'Authorization', value: 'x' }] }, { path: '{{a b}}' }]) await send('post', `rest-requests/${id}/methods`, method(bad)).expect(400);
    const { id: m } = await add(id);
    await send('post', `rest-requests/${id}/methods`, method()).expect(409);
    const { body } = await send('post', `rest-requests/${id}/methods/${m}/send`, { values: { list: '1' } }).expect(200);
    expect(body).toMatchObject({ ok: false, error: expect.stringContaining('{{title}}') });
    expect(heard).toHaveLength(0);
  });

  it('is sent by a rule, once, with the answer added to the ticket', async () => {
    const { id } = await make();
    const { id: m } = await add(id);
    const tag = randomUUID().slice(0, 8);
    const rule = (request: object | null) => ({ name: `Send ${tag}`, table: 'incidents', conditions: `titleLIKE${tag}`, recipients: { people: [], userIds: [], groupIds: [], roles: [] }, tellExisting: true, actions: { request } });
    await send('post', 'notification-rules', rule({ methodId: randomUUID(), values: {}, note: true })).expect(400);
    await send('post', 'notification-rules', rule({ methodId: m, values: { list: 'inbox' }, note: true })).expect(400);
    await send('post', 'notification-rules', rule({ methodId: m, values: { list: 'inbox', title: '{{nonsense}}' }, note: true })).expect(400);
    const { body: made } = await send('post', 'notification-rules', rule({ methodId: m, values: { list: 'inbox', title: '{{number}}: {{title}}' }, note: true })).expect(201);
    const { body: inc } = await send('post', 'tickets', { type: 'incident', title: `Broken ${tag}`, priority: 'P3' }, agent.cookie).expect(201);
    const { body: me } = await get('me').expect(200);
    const orgId = me.orgId as string;
    const { withOrg } = await import('../src/tenancy/tenant.js');
    const check = () => withOrg(orgId, () => app.get(RuleRunner).check(made.id));
    await check();
    await check();
    expect(heard).toHaveLength(0);
    await sender.run();
    await sender.run();
    expect(heard).toHaveLength(1);
    expect(JSON.parse(heard[0].body)).toEqual({ title: `${inc.number}: Broken ${tag}` });
    const { calls } = (await get(`rest-requests/${id}`).expect(200)).body;
    expect(calls).toMatchObject([{ rule: `Send ${tag}`, record: inc.number, state: 'answered', status: 200 }]);
    const { body: comments } = await get(`tickets/${inc.number}/comments`, agent.cookie).expect(200);
    const note = (comments as { body: string; internal: boolean }[]).find((c) => c.body.includes('answered 200'))!;
    expect(note.internal).toBe(true);
    expect(note.body).toContain('{"ok":true}');
    // What was filled in isn't kept.
    const left = await db.execute(sql`select "values" from rest_calls where rule_id = ${made.id}`);
    expect(left.rows).toEqual([{ values: {} }]);
    // It can't be deleted from under the rule.
    await send('delete', `rest-requests/${id}/methods/${m}`).expect(409);
    await send('delete', `rest-requests/${id}`).expect(409);
    await send('delete', `notification-rules/${made.id}`).expect(204);
    await send('delete', `rest-requests/${id}`).expect(204);
  });

  it('stays behind when a rule that sends it moves to another workspace, which must have its own', async () => {
    const { id, name } = await make();
    const { id: m } = await add(id, { path: '', query: [], body: '{}' });
    const set = (await send('post', 'config-sets', { name: `Move ${name}` }).expect(201)).body.id as string;
    await send('post', 'notification-rules', { name: `Moves ${name}`, table: 'incidents', conditions: '', recipients: { people: [], userIds: [], groupIds: [], roles: [] }, actions: { request: { methodId: m, values: {}, note: false } } }).expect(201);
    await send('patch', `config-sets/${set}`, { state: 'complete' }).expect(200);
    const text = (await get(`config-sets/${set}/export`).expect(200)).text;
    expect(text).toContain(`${name}, Add a card`);
    expect(text).not.toContain(KEY);
    const file = JSON.parse(text);
    file.set.instance = randomUUID();
    delete file.signature;
    const { body: there } = await send('post', 'config-sets/retrieve', { content: JSON.stringify(file), trust: true }, other).expect(201);
    expect((await get(`config-sets/${there.id}/preview`, other).expect(200)).body.ready).toBe(false);
    const own = (await send('post', 'rest-requests', input({ name }), other).expect(201)).body.id;
    const { body: ownMethod } = await send('post', `rest-requests/${own}/methods`, method({ path: '', query: [], body: '{}' }), other).expect(201);
    expect((await get(`config-sets/${there.id}/preview`, other).expect(200)).body.ready).toBe(true);
    await send('post', `config-sets/${there.id}/commit`, undefined, other).expect(200);
    const { body: rules } = await get('notification-rules', other).expect(200);
    expect(rules).toMatchObject([{ actions: { request: { methodId: ownMethod.id } } }]);
  });

  it('says so when a rule’s call fails, and doesn’t send it again', async () => {
    const { id } = await make();
    const { id: m } = await add(id, { path: '', query: [], body: '{}' });
    const call = async () => (await db.execute<{ id: string }>(sql`insert into rest_calls (org_id, method_id) select org_id, id from rest_methods where id = ${m} returning id`)).rows[0].id;
    const state = async (n: string) => (await db.execute(sql`select state, status, error from rest_calls where id = ${n}`)).rows[0];
    const refused = await call();
    answer.status = 500;
    await sender.run();
    await sender.run();
    expect(heard).toHaveLength(1);
    expect(await state(refused)).toMatchObject({ state: 'failed', status: 500 });
    // One left half done by a stopped server is closed, not sent again.
    const stuck = await call();
    await db.execute(sql`update rest_calls set state = 'sending', started_at = now() - interval '6 minutes' where id = ${stuck}`);
    await sender.run();
    expect(heard).toHaveLength(1);
    expect(await state(stuck)).toMatchObject({ state: 'failed', error: expect.stringContaining('may have got there') });
  });
});
