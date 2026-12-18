import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { createApp, createUser, deliverEmails, mailbox, signInAdmin, type TestUser } from './helpers.js';

describe('Service status page (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let other: TestUser;
  let agent: TestUser;
  const tag = Date.now();
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'delete' | 'put', path: string, body: object = {}, cookie = agent.cookie) =>
    http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const get = async (path: string, cookie = requester.cookie) => (await http().get(`/api${path}`).set('Cookie', cookie).expect(200)).body;
  const service = async (name: string): Promise<string> => (await send('post', '/status/services', { name: `${name} ${tag}` }, admin).expect(201)).body.id;
  const statusOf = async (id: string) => (await get('/status')).services.find((s: { id: string }) => s.id === id)?.status;
  const incident = async (title: string): Promise<{ id: string; number: string }> => (await send('post', '/tickets', { type: 'incident', title }, requester.cookie).expect(201)).body;

  beforeAll(async () => {
    app = await createApp();
    await app.get<Db>(getDrizzleToken()).execute(sql`delete from nest_outbox.messages`);
    admin = await signInAdmin(app);
    [requester, other, agent] = await Promise.all([createUser(app, admin), createUser(app, admin), createUser(app, admin, ['agent'])]);
  });
  afterAll(() => app?.close());

  it('keeps services to admins and notices to the desk, and shows both to everyone', async () => {
    const id = await service('Printing');
    await send('post', '/status/services', { name: `PRINTING ${tag}` }, admin).expect(409);
    await send('post', '/status/services', { name: 'Mine' }).expect(403);
    const notice = { title: 'Printers', message: 'Looking', services: [{ serviceId: id, status: 'degraded' }] };
    await send('post', '/status/notices', notice, requester.cookie).expect(403);
    for (const bad of [
      { ...notice, services: [] },
      { ...notice, services: [{ serviceId: id, status: 'operational' }] },
      { ...notice, startedAt: new Date(Date.now() + 3_600_000).toISOString() },
      { ...notice, services: [{ serviceId: crypto.randomUUID(), status: 'degraded' }] },
    ])
      await send('post', '/status/notices', bad).expect(400);
    expect(await statusOf(id)).toBe('operational');
  });

  it('follows a notice from posting to resolving, and gives each service its worst open notice', async () => {
    const [mail, wifi] = [await service('Email'), await service('Wi-Fi')];
    const { body: a } = await send('post', '/status/notices', { title: 'Mail is slow', message: 'Queue is long', services: [{ serviceId: mail, status: 'major_outage' }] }).expect(201);
    const { body: b } = await send('post', '/status/notices', {
      title: 'Network trouble',
      message: 'Switch down',
      services: [mail, wifi].map((serviceId) => ({ serviceId, status: 'partial_outage' })),
    }).expect(201);
    expect([await statusOf(mail), await statusOf(wifi)]).toEqual(['major_outage', 'partial_outage']);

    const { body: updated } = await send('post', `/status/notices/${a.id}/updates`, { message: 'Better now', services: [{ serviceId: mail, status: 'degraded' }] }).expect(201);
    expect(updated.updates.map((u: { body: string }) => u.body)).toEqual(['Better now', 'Queue is long']);
    expect(updated.services[0]).toMatchObject({ status: 'degraded', peak: 'major_outage' });
    // The other notice is the worse one now.
    expect(await statusOf(mail)).toBe('partial_outage');

    const ends = await Promise.all([1, 2].map(() => send('post', `/status/notices/${b.id}/updates`, { message: 'Replaced', resolve: true })));
    expect(ends.map((r) => r.status).sort((x, y) => x - y)).toEqual([201, 409]);
    await send('post', `/status/notices/${a.id}/updates`, { message: 'Done', resolve: true }).expect(201);
    expect([await statusOf(mail), await statusOf(wifi)]).toEqual(['operational', 'operational']);
    const page = await get('/status');
    expect(page.recent.map((n: { id: string }) => n.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    // Requesters aren't told who wrote it.
    expect(page.recent.find((n: { id: string }) => n.id === a.id).updates[0].author).toBeNull();
    expect((await get('/status/notices/past?pageSize=1', agent.cookie)).total).toBeGreaterThanOrEqual(2);
  });

  it('lets people join the notice’s incident instead of raising their own', async () => {
    const vpn = await service('VPN');
    const inc = await incident('VPN is down');
    const { body: posted } = await send('post', '/status/notices', { title: 'VPN outage', message: 'On it', services: [{ serviceId: vpn, status: 'major_outage' }], incident: inc.number }).expect(201);
    const path = `/status/notices/${posted.id}`;
    // Whoever raised it is on it already; others can't see it until they join.
    expect(await get(path)).toMatchObject({ joined: true, canJoin: false, incident: { number: inc.number } });
    expect(await get(path, other.cookie)).toMatchObject({ joined: false, canJoin: true, incident: null });
    await http().get(`/api/tickets/${inc.number}`).set('Cookie', other.cookie).expect(404);
    for (const _ of [1, 2]) {
      const { body } = await send('post', `${path}/affects-me`, {}, other.cookie).expect(200);
      expect(body).toMatchObject({ joined: true, canJoin: false, incident: { number: inc.number } });
    }
    expect((await get(`/tickets/${inc.number}`, agent.cookie)).affected).toHaveLength(1);

    // Merged into another incident, the notice follows the one that carries on.
    const survivor = await incident('VPN for everyone');
    await send('post', `/tickets/${inc.number}/merge`, { into: survivor.number }).expect((r) => expect([200, 201]).toContain(r.status));
    expect((await get(path, agent.cookie)).incident.number).toBe(survivor.number);

    await send('patch', path, { incident: null }).expect(200);
    await send('post', `${path}/affects-me`, {}, other.cookie).expect(400);
    await send('patch', path, { incident: inc.number }).expect(400);
    await send('post', `${path}/updates`, { message: 'Back', resolve: true }).expect(201);
    await send('post', `${path}/affects-me`, {}, other.cookie).expect(409);
  });

  it('emails subscribers when a service’s status changes, and only then', async () => {
    const files = await service('Files');
    await send('put', `/status/services/${files}/subscription`, {}, other.cookie).expect(200);
    expect((await get('/status', other.cookie)).services.find((s: { id: string }) => s.id === files).subscribed).toBe(true);
    await deliverEmails(app);
    mailbox(app).clear();
    const { body: n } = await send('post', '/status/notices', { title: 'File server', message: 'Disk full', services: [{ serviceId: files, status: 'degraded' }] }).expect(201);
    await send('post', `/status/notices/${n.id}/updates`, { message: 'Still cleaning up' }).expect(201);
    await send('post', `/status/notices/${n.id}/updates`, { message: 'Cleaned up', resolve: true }).expect(201);
    await deliverEmails(app);
    const inbox = () => mailbox(app).filter({ to: other.email });
    expect(inbox().map((m) => m.subject)).toEqual(['Service status: File server', 'Working again: File server']);
    expect(inbox()[0].html).toContain('is degraded.');

    await send('delete', `/status/services/${files}/subscription`, {}, other.cookie).expect(200);
    mailbox(app).clear();
    await send('post', '/status/notices', { title: 'Again', message: 'Full again', services: [{ serviceId: files, status: 'degraded' }] }).expect(201);
    await deliverEmails(app);
    expect(inbox()).toHaveLength(0);
  });
});
