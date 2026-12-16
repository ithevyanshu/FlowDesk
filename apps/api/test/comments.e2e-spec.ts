import type { INestApplication } from '@nestjs/common';
import { InMemoryDisk } from '@nestjs/storage';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const LOG = Buffer.from('2026-12-16 10:02:11 ERROR VPN tunnel dropped\n');
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 0)]);

describe('Comments, work notes and attachments (e2e)', () => {
  const disk = new InMemoryDisk();
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let stranger: TestUser;
  let agent: TestUser;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp(disk);
    admin = await signInAdmin(app);
    [requester, stranger, agent] = await Promise.all([
      createUser(app, admin),
      createUser(app, admin),
      createUser(app, admin, ['agent']),
    ]);
  });

  afterAll(() => app?.close());

  const raise = async () =>
    (await http().post('/api/tickets').set('Cookie', requester.cookie).send({ type: 'incident', title: 'VPN keeps dropping' }).expect(201))
      .body as { id: string; number: string };
  const comment = (cookie: string, number: string) => http().post(`/api/tickets/${number}/comments`).set('Cookie', cookie);
  const comments = async (cookie: string, number: string) =>
    (await http().get(`/api/tickets/${number}/comments`).set('Cookie', cookie).expect(200)).body as {
      body: string;
      internal: boolean;
      author: { id: string };
      attachments: { id: string; fileName: string; contentType: string; sizeBytes: number }[];
    }[];

  it('keeps work notes from the requester, and counts the first public reply as the first response', async () => {
    const ticket = await raise();
    await comment(requester.cookie, ticket.number).send({ body: 'It drops every ten minutes.' }).expect(201);
    await comment(agent.cookie, ticket.number).send({ body: 'Checked the gateway logs.', internal: true }).expect(201);

    let { body: seen } = await http().get(`/api/tickets/${ticket.number}`).set('Cookie', agent.cookie).expect(200);
    expect(seen.firstRespondedAt).toBeNull(); // a work note isn't a response
    await comment(agent.cookie, ticket.number).send({ body: 'Can you try the new client?' }).expect(201);
    ({ body: seen } = await http().get(`/api/tickets/${ticket.number}`).set('Cookie', agent.cookie).expect(200));
    expect(seen.firstRespondedAt).not.toBeNull();

    expect((await comments(agent.cookie, ticket.number)).map((c) => [c.body, c.internal])).toEqual([
      ['It drops every ten minutes.', false],
      ['Checked the gateway logs.', true],
      ['Can you try the new client?', false],
    ]);
    expect((await comments(requester.cookie, ticket.number)).map((c) => c.body)).toEqual([
      'It drops every ten minutes.',
      'Can you try the new client?',
    ]);
  });

  it('refuses work notes from requesters, empty notes, and notes on tickets the caller cannot see', async () => {
    const ticket = await raise();
    await comment(requester.cookie, ticket.number).send({ body: 'Sneaky', internal: true }).expect(403);
    await comment(requester.cookie, ticket.number).send({ body: '   ' }).expect(400);
    await comment(stranger.cookie, ticket.number).send({ body: 'Hello?' }).expect(404);
    await http().get(`/api/tickets/${ticket.number}/comments`).set('Cookie', stranger.cookie).expect(404);
  });

  it('stores files checked by their bytes, and serves them only to those who may see them', async () => {
    const ticket = await raise();
    const { body: reply } = await comment(requester.cookie, ticket.number)
      .field('body', 'Screenshot and log attached')
      .attach('files', PNG, 'error.png')
      .attach('files', LOG, 'vpn.log')
      .expect(201);
    expect(reply.attachments).toMatchObject([
      { fileName: 'error.png', contentType: 'image/png', sizeBytes: PNG.length },
      { fileName: 'vpn.log', contentType: 'text/plain; charset=utf-8', sizeBytes: LOG.length },
    ]);

    const [png, log] = reply.attachments;
    const image = await http().get(`/api/tickets/${ticket.number}/attachments/${png.id}`).set('Cookie', agent.cookie).expect(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.headers['content-disposition']).toMatch(/^inline/);
    expect(Buffer.from(image.body)).toEqual(PNG);
    const text = await http().get(`/api/tickets/${ticket.number}/attachments/${log.id}`).set('Cookie', requester.cookie).expect(200);
    expect(text.headers['content-disposition']).toMatch(/^attachment; filename="vpn.log"/);
    await http().get(`/api/tickets/${ticket.number}/attachments/${png.id}`).set('Cookie', stranger.cookie).expect(404);

    // A file on a work note is invisible to the requester.
    const { body: note } = await comment(agent.cookie, ticket.number)
      .field('body', 'Packet capture')
      .field('internal', 'true')
      .attach('files', LOG, 'capture.txt')
      .expect(201);
    await http().get(`/api/tickets/${ticket.number}/attachments/${note.attachments[0].id}`).set('Cookie', requester.cookie).expect(404);
    await http().get(`/api/tickets/${ticket.number}/attachments/${note.attachments[0].id}`).set('Cookie', agent.cookie).expect(200);
  });

  it('refuses disguised files and leaves nothing stored when a note is refused', async () => {
    const ticket = await raise();
    const before = disk.keys().length;
    await comment(requester.cookie, ticket.number).field('body', 'see file').attach('files', EXE, 'invoice.pdf').expect(415);
    // Stored, then refused by the rules: the files are deleted again.
    await comment(stranger.cookie, ticket.number).field('body', 'mine').attach('files', PNG, 'x.png').expect(404);
    await comment(requester.cookie, ticket.number).field('internal', 'true').attach('files', PNG, 'x.png').expect(403);
    await comment(requester.cookie, ticket.number).field('internal', 'maybe').attach('files', PNG, 'x.png').expect(400);
    expect(disk.keys().length).toBe(before);

    // A file alone is a valid note.
    await comment(requester.cookie, ticket.number).attach('files', PNG, 'only-a-file.png').expect(201);
    expect(disk.keys().length).toBe(before + 1);
  });

  it('closes the conversation once the ticket is closed', async () => {
    const ticket = await raise();
    const move = (cookie: string, to: string, note?: string) =>
      http().post(`/api/tickets/${ticket.number}/transitions`).set('Cookie', cookie).send({ to, note }).expect(200);
    await http().patch(`/api/tickets/${ticket.number}`).set('Cookie', admin).send({ assigneeId: agent.id }).expect(200);
    await move(agent.cookie, 'in_progress');
    await move(agent.cookie, 'resolved', 'Replaced the VPN client');
    await move(requester.cookie, 'closed');

    await comment(requester.cookie, ticket.number).send({ body: 'Thanks!' }).expect(403);
    await comment(agent.cookie, ticket.number).send({ body: 'Late note', internal: true }).expect(403);
  });
});
