import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { WebhookSender } from '../src/webhooks/webhook-sender.service.js';
import { createApp, createUser, signUp, type TestUser } from './helpers.js';

/** Other systems told when records change: what they hear, that it's from here, and what happens when they don't answer. */
describe('Webhooks (e2e)', () => {
  let app: INestApplication<App>;
  let db: Db;
  let sender: WebhookSender;
  let receiver: Server;
  let url: string;
  let admin: string;
  let other: string;
  let agent: TestUser;
  let answer = 200;
  let heard: { headers: Record<string, unknown>; body: string; json: { event: string; action: string; by: string; record: Record<string, string>; changes: Record<string, { from: unknown; to: unknown }> } }[] = [];
  const saved = { ...process.env };
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'put' | 'delete', path: string, body?: object, cookie = admin) => http()[method](`/api/${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie = admin) => http().get(`/api/${path}`).set('Cookie', cookie);
  const hook = (over: object = {}) => ({ name: `Hook ${randomUUID().slice(0, 8)}`, url, tables: ['incidents'], events: ['created', 'updated'], ...over });
  const make = async (over: object = {}) => (await send('post', 'webhooks', hook(over)).expect(201)).body as { id: string; secret: string; name: string };
  const incident = async (title: string) => (await send('post', 'tickets', { type: 'incident', title, priority: 'P3' }, agent.cookie).expect(201)).body as { id: string; number: string };
  const workspace = async () => {
    const run = randomUUID().slice(0, 8);
    const res = await signUp(app, { organisation: { name: `Hooks ${run}`, kind: 'company' }, admin: { name: 'Hooks Admin', email: `hooks-${run}@example.com`, password: 'hooks-password-123' } });
    return ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
  };

  beforeAll(async () => {
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    process.env.WEBHOOK_PRIVATE_HOSTS = 'on';
    receiver = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        heard.push({ headers: req.headers, body, json: JSON.parse(body) });
        res.writeHead(answer, answer === 302 ? { location: '/elsewhere' } : {}).end();
      });
    });
    await new Promise<void>((done) => receiver.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/in?key=their-own-key`;
    app = await createApp();
    db = app.get(getDrizzleToken());
    sender = app.get(WebhookSender);
    [admin, other] = [await workspace(), await workspace()];
    agent = await createUser(app, admin, ['agent']);
  });
  beforeEach(() => {
    answer = 200;
    heard = [];
  });
  afterEach(() => db.execute(sql`delete from webhooks`));
  afterAll(async () => {
    process.env = saved;
    receiver?.close();
    await app?.close();
  });

  it('is for the workspace’s admins, and shows the secret once', async () => {
    const { id, secret } = await make();
    expect(secret).toMatch(/^whsec_/);
    expect(JSON.stringify((await get(`webhooks/${id}`).expect(200)).body)).not.toContain('secret');
    expect(JSON.stringify((await get('webhooks').expect(200)).body)).not.toContain('secret');
    await get('webhooks', agent.cookie).expect(403);
    await send('post', 'webhooks', hook(), agent.cookie).expect(403);
    await get(`webhooks/${id}`, other).expect(404);
    await send('post', `webhooks/${id}/test`, {}, other).expect(404);
    await send('post', `webhooks/${id}/secret`, {}, other).expect(404);
    await send('delete', `webhooks/${id}`, undefined, other).expect(404);
    expect((await get('webhooks', other).expect(200)).body).toEqual([]);
    // The address may hold a key of the receiver's: the history names the server only.
    const rows = await db.execute(sql`select changes::text as c from audit_log where entity_type = 'webhook'`);
    expect(JSON.stringify(rows.rows)).not.toContain('their-own-key');
  });

  it('sends what happened, in order and signed, for the records and events chosen', async () => {
    const { secret } = await make();
    const { id: news } = await make({ events: ['created'], tables: ['problems'] });
    const inc = await incident('Hooks hear this');
    await send('patch', `tickets/${inc.number}`, { priority: 'P2' }, agent.cookie).expect(200);
    await sender.run();
    expect(heard[0].json).toMatchObject({ event: 'incidents.created', action: 'created', record: { number: inc.number, title: 'Hooks hear this' } });
    expect(heard[0].json.record.url).toContain(`/tickets/${inc.number}`);
    const edit = heard.find((h) => h.json.changes.priority)!;
    expect(edit.json).toMatchObject({ event: 'incidents.updated', changes: { priority: { from: 'P3', to: 'P2' } } });
    expect(heard.every((h) => h.json.event.startsWith('incidents.'))).toBe(true);
    const [, t, v1] = String(edit.headers['x-flowdesk-signature']).match(/^t=(\d+),v1=([0-9a-f]{64})$/)!;
    expect(v1).toBe(createHmac('sha256', secret).update(`${t}.${edit.body}`).digest('hex'));
    const n = heard.length;
    await sender.run();
    expect(heard).toHaveLength(n);
    expect((await get(`webhooks/${news}`).expect(200)).body.deliveries).toEqual([]);
  });

  it('keeps messages while the receiver is down, and moves past one it refuses', async () => {
    const { id } = await make({ events: ['created'] });
    answer = 503;
    await incident('First');
    await incident('Second');
    await sender.run();
    await sender.run();
    // It waits after a failure, holding the rest back.
    expect(heard).toHaveLength(1);
    let { body } = await get(`webhooks/${id}`).expect(200);
    expect(body).toMatchObject({ waiting: 2, failures: 1, lastError: expect.stringContaining('503') });
    answer = 200;
    heard = [];
    await db.execute(sql`update webhooks set retry_at = now() - interval '1 second'`);
    await sender.run();
    expect(heard.map((h) => h.json.record.title)).toEqual(['First', 'Second']);

    answer = 400;
    await incident('Third');
    await sender.run();
    ({ body } = await get(`webhooks/${id}`).expect(200));
    expect(body.deliveries[0]).toMatchObject({ state: 'failed', error: expect.stringContaining('400') });
    answer = 200;
    await send('post', `webhooks/${id}/deliveries/${body.deliveries[0].id}/again`).expect(200);
    heard = [];
    await sender.run();
    expect(heard.map((h) => h.json.record.title)).toEqual(['Third']);
    // A redirect isn't followed.
    answer = 302;
    expect((await send('post', `webhooks/${id}/test`).expect(200)).body).toMatchObject({ ok: false, error: expect.stringContaining('redirect') });
  });

  it('switches one off after days of nothing getting through', async () => {
    const { id } = await make({ events: ['created'] });
    answer = 500;
    await incident('Nobody home');
    await db.execute(sql`update webhooks set failing_since = now() - interval '4 days', failures = 9`);
    await sender.run();
    expect((await get(`webhooks/${id}`).expect(200)).body).toMatchObject({ active: false, waiting: 0 });
  });

  it('reaches no private address unless the operator allows it, and wants https outside', async () => {
    process.env.WEBHOOK_PRIVATE_HOSTS = 'off';
    const { id } = await make();
    const test = async () => (await send('post', `webhooks/${id}/test`).expect(200)).body as { ok: boolean; error: string };
    expect((await test()).error).toContain('private network');
    await send('put', `webhooks/${id}`, hook({ url: 'http://169.254.169.254/latest/meta-data' })).expect(200);
    expect((await test()).error).toContain('private network');
    await send('put', `webhooks/${id}`, hook({ url: 'http://8.8.8.8/in' })).expect(200);
    expect((await test()).error).toContain('https://');
    expect(heard).toEqual([]);
    process.env.WEBHOOK_PRIVATE_HOSTS = 'on';
    await send('post', 'webhooks', hook({ url: 'https://me:pw@example.com/' })).expect(400);
    await send('post', 'webhooks', hook({ url: 'file:///etc/passwd' })).expect(400);
    await send('post', 'webhooks', hook({ tables: ['employees'] })).expect(400);
  });

  it('leaves out what an erased contact’s history said', async () => {
    await send('patch', 'organisation', { crmEnabled: true }).expect(200);
    await make({ tables: ['contacts'] });
    const { body: contact } = await send('post', 'contacts', { name: 'Vani Rao', email: `vani-${randomUUID().slice(0, 6)}@example.org` }).expect(201);
    await send('post', `contacts/${contact.id}/erase`, {}).expect(200);
    await sender.run();
    expect(heard.length).toBeGreaterThan(0);
    expect(JSON.stringify(heard.map((h) => h.json))).not.toContain('Vani');
  });
});
