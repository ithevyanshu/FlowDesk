import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { decodeClone } from '../src/cloning/clone-file.js';
import type { Db } from '../src/database/db.js';
import { createApp, createUser } from './helpers.js';

const cookieOf = (res: request.Response) => ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='))!.split(';')[0];
const PASSWORD = 'a-long-password-123';

// Two workspaces in one database stand in for two servers, which really talk over HTTP. "Elsewhere"
// passes requests on and changes the instance's id in the answers, as if they came from another one.
describe('Pulling from another FlowDesk (e2e)', () => {
  let app: INestApplication<App>;
  let db: Db;
  let here: string;
  let elsewhere: Server;
  let there: string;
  const instance = randomUUID();
  /** Set to answer in place of the real one. */
  let misbehave: ((req: IncomingMessage, res: ServerResponse) => void) | null = null;
  const asked: string[] = [];
  let source: string; // admin of the workspace pulled from
  let sourceAdmin: string;
  let target: string; // admin of the workspace that pulls
  const tag = randomUUID().slice(0, 8);
  const names = { source: `Source ${tag}`, target: `Target ${tag}` };
  const saved = { ...process.env };
  const http = () => request(app.getHttpServer());

  const get = (path: string, cookie: string) => http().get(`/api${path}`).set('Cookie', cookie);
  const post = (path: string, cookie: string, body: object = {}) => http().post(`/api${path}`).set('Cookie', cookie).send(body);
  const signUp = async (name: string) => {
    const res = await http()
      .post('/api/signup')
      .send({ organisation: { name, kind: 'company' }, admin: { name: `Admin of ${name}`, email: `${name.replace(' ', '-').toLowerCase()}@example.com`, password: PASSWORD }, timeZone: 'Asia/Kolkata' })
      .expect(201);
    return cookieOf(res);
  };
  const newKey = async (kind: string, more: object = {}) => (await post('/pull-keys', source, { name: `Key ${kind}`, kind, hours: 1, ...more }).expect(201)).body as { id: string; key: string; expiresAt: string };
  const connect = (key: string, url = there) => post('/connections', target, { name: 'Production', url, key });
  const pull = (path: string, key?: string) => {
    const req = path === '/clone' ? http().post('/api/pull/clone') : http().get(`/api/pull${path}`);
    return key ? req.set('Authorization', `Bearer ${key}`) : req;
  };

  beforeAll(async () => {
    delete process.env.TRANSFER_KEY;
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    process.env.PULL_PRIVATE_HOSTS = 'on';
    app = await createApp();
    db = app.get<Db>(getDrizzleToken());
    await app.listen(0, '127.0.0.1');
    here = `http://127.0.0.1:${new URL(await app.getUrl()).port}`;
    elsewhere = createServer((req, res) => {
      asked.push(`${req.method} ${req.url}`);
      if (misbehave) return misbehave(req, res);
      void fetch(`${here}${req.url}`, { method: req.method, headers: { authorization: req.headers.authorization ?? '' } }).then(async (answer) => {
        let body = Buffer.from(await answer.arrayBuffer());
        const { rows } = await db.execute<{ id: string }>(sql`select id from instance`);
        if (req.url !== '/api/pull/clone') body = Buffer.from(body.toString('utf8').replaceAll(rows[0].id, instance));
        res.writeHead(answer.status, { 'x-flowdesk-pull': answer.headers.get('x-flowdesk-pull') ?? '' }).end(body);
      });
    });
    await new Promise<void>((done) => elsewhere.listen(0, '127.0.0.1', done));
    there = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}`;
    source = await signUp(names.source);
    target = await signUp(names.target);
    sourceAdmin = (await db.execute<{ id: string }>(sql`select u.id from users u join organisations o on o.id = u.org_id where o.name = ${names.source}`)).rows[0].id;
  });

  afterEach(() => {
    misbehave = null;
  });
  afterAll(async () => {
    for (const k of ['TRANSFER_KEY', 'SECRETS_KEY', 'PULL_PRIVATE_HOSTS']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    elsewhere?.closeAllConnections();
    elsewhere?.close();
    await app?.close();
  });

  it('pulls complete config sets, and changes nothing until they’re committed', async () => {
    const set = (await post('/config-sets', source, { name: `VPN ${tag}` }).expect(201)).body as { id: string };
    await post('/categories', source, { name: `VPN ${tag}` }).expect(201);
    const { key } = await newKey('config_sets');
    const made = (await connect(key).expect(201)).body;
    expect(made).toMatchObject({ kind: 'config_sets', workspace: names.source, url: there });
    // The key goes in and never comes out, on either side.
    const shown = JSON.stringify([made, (await get('/connections', target).expect(200)).body, (await get('/pull-keys', source).expect(200)).body]);
    expect(shown).not.toContain(key);
    expect(shown).not.toMatch(/hash|encrypted/i);
    const stored = await db.execute<{ row: string }>(sql`select row_to_json(p)::text as row from pull_keys p union all select row_to_json(c)::text from connections c`);
    expect(stored.rows.map((r) => r.row).join()).not.toContain(key.split('_')[2]);

    // A set still in progress isn't offered, nor served to someone who knows its id.
    const sets = async () => (await get(`/connections/${made.id}/config-sets`, target).expect(200)).body as { id: string; here: { state: string } | null }[];
    expect(await sets()).toEqual([]);
    await pull(`/config-sets/${set.id}`, key).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
    await http().patch(`/api/config-sets/${set.id}`).set('Cookie', source).send({ state: 'complete' }).expect(200);
    expect(await sets()).toMatchObject([{ id: set.id, entries: 1, here: null }]);

    const retrieve = (trust: boolean) => post(`/connections/${made.id}/config-sets/${set.id}/retrieve`, target, { trust });
    expect((await retrieve(false).expect(400)).body.message).toMatch(/isn’t signed/);
    const got = (await retrieve(true).expect(201)).body as { id: string };
    expect((await get(`/config-sets/${got.id}/preview`, target).expect(200)).body.rows).toMatchObject([{ table: 'categories', name: `VPN ${tag}` }]);
    const categories = JSON.stringify((await get('/categories', target).expect(200)).body);
    expect(categories).not.toContain(`VPN ${tag}`);
    expect((await sets())[0].here).toMatchObject({ id: got.id, state: 'retrieved' });

    // Signed with the same transfer key, it needs no trust… but the stand-in changed it, which shows.
    process.env.TRANSFER_KEY = 'k'.repeat(40);
    expect((await retrieve(false)).status).toBe(400);
    delete process.env.TRANSFER_KEY;

    // The source knows which key was used.
    const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n from audit_log where action = 'exported' and changes->'pullKey'->>'to' = 'Key config_sets' and actor_id = ${sourceAdmin}`);
    expect(rows[0].n).toBeGreaterThan(0);
  });

  it('opens only what the key was made for, while it lasts', async () => {
    const sets = await newKey('config_sets');
    const test = await newKey('test', { maskText: true });
    await pull('/clone', sets.key).expect(409);
    await pull('/config-sets', test.key).expect(409);
    expect((await pull('', test.key).expect(200)).body).toMatchObject({ kind: 'test', maskText: true, workspace: names.source });
    const res = await pull('');
    expect(res.status).toBe(401);
    expect(res.headers['cache-control']).toBe('no-store');

    // A wrong secret, a wrong id, and junk all get the same answer.
    const flipped = test.key.slice(0, -1) + (test.key.endsWith('A') ? 'B' : 'A');
    const other = test.key.replace(/_[0-9a-f]{32}_/, `_${'0'.repeat(32)}_`);
    const answers = new Set<string>();
    for (const bad of [test.key.slice(0, -2) + (test.key.at(-2) === 'x' ? 'y' : 'x') + test.key.at(-1), other, 'junk', flipped.slice(0, 20)]) answers.add((await pull('', bad).expect(401)).body.message);
    expect(answers.size).toBe(1);

    // Expired, its maker no longer an admin, switched off, or the key removed.
    const works = async (status: number) => pull('', test.key).expect(status);
    await db.execute(sql`update pull_keys set expires_at = now() - interval '1 minute' where id = ${test.id}`);
    await works(401);
    await db.execute(sql`update pull_keys set expires_at = now() + interval '1 hour' where id = ${test.id}`);
    await works(200);
    await db.execute(sql`update users set roles = '{agent}' where id = ${sourceAdmin}`);
    await works(401);
    await db.execute(sql`update users set roles = '{admin}', active = false where id = ${sourceAdmin}`);
    await works(401);
    await db.execute(sql`update users set active = true where id = ${sourceAdmin}`);
    await works(200);
    // Another workspace's admin can't remove it; its own can.
    await http().delete(`/api/pull-keys/${test.id}`).set('Cookie', target).expect(404);
    await http().delete(`/api/pull-keys/${test.id}`).set('Cookie', source).expect(204);
    await works(401);

    // The more a key opens, the shorter it lasts.
    await post('/pull-keys', source, { name: 'Too long', kind: 'test', hours: 169 }).expect(400);
    // The key signs nobody in.
    await http().get('/api/tickets').set('Authorization', `Bearer ${sets.key}`).expect(401);
  });

  it('pulls a test copy into a new workspace, masked as the key says', async () => {
    await post('/tickets', source, { type: 'incident', title: `Payroll secret ${tag}` }).expect(201);
    const { key } = await newKey('test', { maskText: true });
    const { id } = (await connect(key).expect(201)).body as { id: string };
    const admin = { name: 'Tess Tester', email: `tess-${tag}@example.com`, password: PASSWORD };
    const report = (await post(`/connections/${id}/restore`, target, { name: `Copy ${tag}`, trust: true, admin }).expect(201)).body;
    expect(report).toMatchObject({ masked: true, counts: { tickets: 1 } });
    const { rows } = await db.execute<{ text: string }>(sql`select string_agg(t.title, ',') as text from tickets t join organisations o on o.id = t.org_id where o.name = ${`Copy ${tag}`}`);
    expect(rows[0].text).not.toContain('Payroll');
    // The copy has no way in or out of its own.
    const copied = await db.execute<{ n: number }>(sql`select ((select count(*) from pull_keys k join organisations o on o.id = k.org_id where o.name = ${`Copy ${tag}`}) + (select count(*) from connections c join organisations o on o.id = c.org_id where o.name = ${`Copy ${tag}`}))::int as n`);
    expect(copied.rows[0].n).toBe(0);
    // A second copy straight away is refused: each is heavy to make.
    expect((await post(`/connections/${id}/restore`, target, { name: `Copy 2 ${tag}`, trust: true, admin }).expect(400)).body.message).toMatch(/half a minute/);
  });

  it('refreshes this workspace from it, after checking the name and with a backup', async () => {
    const { key } = await newKey('test');
    const { id } = (await connect(key).expect(201)).body as { id: string };
    asked.length = 0;
    expect((await post(`/connections/${id}/refresh`, target, { confirm: 'Wrong', trust: true }).expect(400)).body.message).toMatch(/to confirm/);
    expect(asked).toEqual([]);
    const report = (await post(`/connections/${id}/refresh`, target, { confirm: names.target, trust: true }).expect(201)).body;
    expect(report.counts.tickets).toBe(1);
    expect(asked).toEqual(['POST /api/pull/clone']);
    // Still this workspace, its admin and its connections; the ticket came over; it can be undone.
    expect(JSON.stringify((await get('/tickets', target).expect(200)).body)).toContain(`Payroll secret ${tag}`);
    expect((await get(`/connections/${id}`, target).expect(200)).body.lastPulledAt).toBeTruthy();
    const [backup] = (await get('/clones/backups', target).expect(200)).body as { id: string; canUndo: boolean }[];
    expect(backup.canUndo).toBe(true);
    await post(`/clones/backups/${backup.id}/undo`, target, { confirm: names.target }).expect(201);
  });

  it('moves a workspace only encrypted', async () => {
    expect((await post('/pull-keys', source, { name: 'Move', kind: 'move', hours: 1 }).expect(400)).body.message).toMatch(/TRANSFER_KEY/);
    process.env.TRANSFER_KEY = 'm'.repeat(40);
    const { key } = await newKey('move');
    const bytes = Buffer.from(await (await fetch(`${here}/api/pull/clone`, { method: 'POST', headers: { authorization: `Bearer ${key}` } })).arrayBuffer());
    const { payload, encrypted } = decodeClone(bytes);
    expect(encrypted).toBe(true);
    expect(payload.manifest.mode).toBe('move');
    // Were the key taken away since, nothing is sent in the clear.
    delete process.env.TRANSFER_KEY;
    await db.execute(sql`update pull_keys set last_used_at = null`);
    await pull('/clone', key).expect(400);
  });

  it('doesn’t reach into private networks, follow redirects or swallow anything', async () => {
    const { key } = await newKey('test');
    process.env.PULL_PRIVATE_HOSTS = 'off';
    asked.length = 0;
    for (const url of [there, there.replace('127.0.0.1', 'localhost'), 'http://[::1]:3000', 'http://169.254.169.254', 'https://10.0.0.5', 'http://[::ffff:127.0.0.1]:3000', 'http://2130706433'])
      expect((await connect(key, url).expect(400)).body.message).toMatch(/private network/);
    expect(asked).toEqual([]);
    // Out on the internet, only https.
    expect((await connect(key, 'http://93.184.216.34').expect(400)).body.message).toMatch(/https/);
    process.env.PULL_PRIVATE_HOSTS = 'on';
    await connect(key, 'ftp://example.com').expect(400);
    await connect(key, 'http://user:pw@127.0.0.1').expect(400);

    const answers = async (work: typeof misbehave) => {
      misbehave = work;
      return (await connect(key).expect(400)).body.message as string;
    };
    asked.length = 0;
    expect(await answers((_req, res) => res.writeHead(302, { location: `${there}/internal`, 'x-flowdesk-pull': '1' }).end())).toMatch(/error 302/);
    expect(asked).toEqual(['GET /api/pull']);
    // Something else that answers there: what it says isn't passed on.
    const secret = await answers((_req, res) => res.writeHead(500).end('{"message":"internal detail"}'));
    expect(secret).toMatch(/doesn’t answer as a FlowDesk/);
    expect(secret).not.toContain('internal detail');
    expect(await answers((_req, res) => res.writeHead(200, { 'x-flowdesk-pull': '1' }).end(Buffer.alloc(3_000_000, 32)))).toMatch(/too big/);
    expect(await answers((_req, res) => res.writeHead(200, { 'x-flowdesk-pull': '1' }).end('{"kind":"everything"}'))).toMatch(/can’t be read/);
    expect(await answers((_req, res) => res.writeHead(200, { 'x-flowdesk-pull': '1' }).end('<html>'))).toMatch(/can’t be read/);
    expect(await answers((_req, res) => { res.writeHead(200, { 'x-flowdesk-pull': '1', 'content-length': '500' }); res.write('{'); setTimeout(() => res.destroy(), 50); })).toMatch(/Couldn’t reach|stopped before/);
    expect((await connect('not-a-key').expect(400)).body.message).toMatch(/whole pull key/);
    expect((await connect(key, 'http://127.0.0.1:1').expect(400)).body.message).toMatch(/Nothing answers/);
  });

  it('is for admins, each in their own workspace', async () => {
    const { key } = await newKey('test');
    const { id } = (await connect(key).expect(201)).body as { id: string };
    await get(`/connections/${id}`, source).expect(404);
    await post(`/connections/${id}/restore`, source, { name: 'Stolen copy', trust: true }).expect(404);
    await http().delete(`/api/connections/${id}`).set('Cookie', source).expect(404);
    const agent = await createUser(app, target, ['agent']);
    await get('/connections', agent.cookie).expect(403);
    await get('/pull-keys', agent.cookie).expect(403);
    await post('/pull-keys', agent.cookie, { name: 'Mine', kind: 'test', hours: 1 }).expect(403);
    await http().delete(`/api/connections/${id}`).set('Cookie', target).expect(204);
    await get(`/connections/${id}`, target).expect(404);
  });
});
