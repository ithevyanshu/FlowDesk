import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, type TestUser } from './helpers.js';

interface Section {
  id: string;
  name: string;
  roles: string[];
  topics: { label: string; address: string }[];
}

/** The sections admins add to the modules menu: who sets them up, who sees them, and what a topic can lead to. */
describe('Menu sections (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let other: string;
  let agent: TestUser;
  let manager: TestUser;
  let requester: TestUser;
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'put' | 'delete', path: string, body: object | undefined, cookie: string) => http()[method](`/api/${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie: string) => http().get(`/api/${path}`).set('Cookie', cookie);
  const names = async (cookie: string) => ((await get('menu-sections', cookie).expect(200)).body as Section[]).map((s) => s.name);
  const topic = { label: 'Help', address: '/kb' };
  const workspace = async () => {
    const run = randomUUID().slice(0, 8);
    const res = await http()
      .post('/api/signup')
      .send({ organisation: { name: `Menu ${run}`, kind: 'company' }, admin: { name: 'Menu Admin', email: `menu-${run}@example.com`, password: 'menu-password-123' } })
      .expect(201);
    return ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('__Host-sid='))!
      .split(';')[0];
  };

  beforeAll(async () => {
    app = await createApp();
    [admin, other] = [await workspace(), await workspace()];
    [agent, manager, requester] = await Promise.all([createUser(app, admin, ['agent']), createUser(app, admin, ['manager']), createUser(app, admin)]);
  });
  afterAll(() => app?.close());

  it('shows a section to those it’s for, in the order the admin chose', async () => {
    await send('post', 'menu-sections', { name: 'Team links', topics: [topic, { label: 'Wiki', address: 'https://wiki.example.com/start' }] }, admin).expect(201);
    const { body } = await send('post', 'menu-sections', { name: 'Leads', roles: ['manager'], topics: [topic] }, admin).expect(201);
    const [team, leads] = body as Section[];
    expect(await names(agent.cookie)).toEqual(['Team links']);
    expect(await names(manager.cookie)).toEqual(['Team links', 'Leads']);
    expect(await names(admin)).toEqual(['Team links', 'Leads']);
    // The portal has no menu, and another workspace has its own.
    expect(await names(requester.cookie)).toEqual([]);
    expect(await names(other)).toEqual([]);
    await http().get('/api/menu-sections').expect(401);

    await send('put', 'menu-sections/order', { ids: [leads.id, team.id] }, admin).expect(200);
    expect(await names(manager.cookie)).toEqual(['Leads', 'Team links']);
    await send('put', 'menu-sections/order', { ids: [leads.id] }, admin).expect(400);

    await send('patch', `menu-sections/${leads.id}`, { roles: [] }, admin).expect(200);
    expect(await names(agent.cookie)).toEqual(['Leads', 'Team links']);
    await send('delete', `menu-sections/${leads.id}`, undefined, admin).expect(200);
    expect(await names(agent.cookie)).toEqual(['Team links']);
  });

  it('is only for admins to change, in their own workspace', async () => {
    const [{ id }] = (await get('menu-sections/all', admin).expect(200)).body as Section[];
    for (const cookie of [agent.cookie, manager.cookie, requester.cookie]) {
      await get('menu-sections/all', cookie).expect(403);
      await send('post', 'menu-sections', { name: 'Mine', topics: [topic] }, cookie).expect(403);
      await send('patch', `menu-sections/${id}`, { name: 'Mine' }, cookie).expect(403);
      await send('put', 'menu-sections/order', { ids: [id] }, cookie).expect(403);
      await send('delete', `menu-sections/${id}`, undefined, cookie).expect(403);
    }
    await send('patch', `menu-sections/${id}`, { name: 'Theirs' }, other).expect(404);
    await send('delete', `menu-sections/${id}`, undefined, other).expect(404);
    await send('patch', 'menu-sections/not-an-id', { name: 'Odd' }, admin).expect(400);
    await send('delete', 'menu-sections/not-an-id', undefined, admin).expect(400);
    expect(await names(admin)).toEqual(['Team links']);
  });

  it('only takes addresses that are safe to click', async () => {
    const add = (address: string) => send('post', 'menu-sections', { name: `S ${randomUUID().slice(0, 6)}`, topics: [{ label: 'X', address }] }, admin);
    for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example', '/\tx/evil', 'kb', 'ftp://example.com', 'https://', 'https://me:secret@example.com', 'https://a b.example'])
      expect([bad, (await add(bad)).status]).toEqual([bad, 400]);
    for (const good of ['/tickets?status=&priority=P1', 'http://intranet.example:8080/a', 'https://example.com/?q=1#top']) expect([good, (await add(good)).status]).toEqual([good, 201]);
    const twice = await send('post', 'menu-sections', { name: 'Twice', topics: [topic, topic] }, admin);
    expect(twice.status).toBe(400);
    await send('post', 'menu-sections', { name: 'Empty', topics: [] }, admin).expect(400);
    await send('post', 'menu-sections', { name: 'team LINKS', topics: [topic] }, admin).expect(409);
  });

  it('moves with a config set, and a file can’t bring an unsafe address', async () => {
    const set = (await send('post', 'config-sets', { name: 'Menu move' }, admin).expect(201)).body as { id: string };
    await send('post', 'menu-sections', { name: 'Moved', roles: ['agent'], topics: [topic] }, admin).expect(201);
    await send('patch', `config-sets/${set.id}`, { state: 'complete' }, admin).expect(200);
    const file = JSON.parse((await get(`config-sets/${set.id}/export`, admin).expect(200)).text);
    file.set.instance = randomUUID();
    delete file.signature;
    const retrieve = (content: object) => send('post', 'config-sets/retrieve', { content: JSON.stringify(content), trust: true }, other);
    const { id } = (await retrieve(file).expect(201)).body as { id: string };
    expect((await get(`config-sets/${id}/preview`, other).expect(200)).body).toMatchObject({ ready: true, rows: [{ table: 'menu_sections', result: 'create' }] });
    expect((await send('post', `config-sets/${id}/commit`, {}, other)).status).toBeLessThan(300);
    expect((await get('menu-sections/all', other).expect(200)).body).toMatchObject([{ name: 'Moved', roles: ['agent'], topics: [topic] }]);

    file.set.instance = randomUUID();
    file.entries[0].data.name = 'Trap';
    file.entries[0].data.topics[0].address = 'javascript:alert(1)';
    const bad = await retrieve(file);
    if (bad.status < 300) expect((await get(`config-sets/${bad.body.id}/preview`, other).expect(200)).body.ready).toBe(false);
    expect(await names(other)).toEqual(['Moved']);
  });
});
