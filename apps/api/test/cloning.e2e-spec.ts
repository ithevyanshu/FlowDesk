import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { createApp, signIn, signInAdmin } from './helpers.js';

const cookieOf = (res: request.Response) =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-sid='))!
    .split(';')[0];

const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000',
  'hex',
);

/** supertest hands binary bodies back as a Buffer only when asked to. */
const binary = (
  res: request.Response,
  cb: (err: Error | null, body: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

// One database stands in for two instances. A "move" can't land on the instance its people are
// already on (emails are unique per instance), so the test renames the source's people after
// exporting, as if the clone were restored on another server.
describe('Cloning (e2e)', () => {
  let app: INestApplication<App>;
  let db: Db;
  let source: string; // the source workspace's admin
  const tag = randomUUID().slice(0, 8);
  const owner = {
    name: `Olive Owner ${tag}`,
    email: `olive-${tag}@example.com`,
    password: 'olive-password-123',
  };
  const helper = {
    name: `Hari Helper ${tag}`,
    email: `hari-${tag}@example.com`,
    password: 'hari-password-1234',
  };
  let ticket: { id: string; number: string };
  const http = () => request(app.getHttpServer());
  const outbox = async () =>
    (
      await db.execute<{ n: number }>(
        sql`select count(*)::int as n from nest_outbox.messages`,
      )
    ).rows[0].n;
  const exportClone = async (mode: 'move' | 'test', maskText = false) =>
    (
      await http()
        .get(`/api/clones/export?mode=${mode}&maskText=${maskText}`)
        .set('Cookie', source)
        .buffer(true)
        .parse(binary)
        .expect(200)
    ).body as Buffer;
  const restore = (
    cookie: string,
    file: Buffer,
    fields: Record<string, string>,
  ) => {
    let req = http()
      .post('/api/clones/restore')
      .set('Cookie', cookie)
      .attach('file', file, 'workspace.flowdesk-clone');
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req;
  };

  beforeAll(async () => {
    delete process.env.TRANSFER_KEY;
    app = await createApp();
    db = app.get<Db>(getDrizzleToken());
    const res = await http()
      .post('/api/signup')
      .send({
        organisation: { name: `Source ${tag}`, kind: 'company' },
        admin: owner,
        timeZone: 'Asia/Kolkata',
      })
      .expect(201);
    source = cookieOf(res);
    // Someone else, a ticket mentioning them, a reply with a file.
    const made = await http()
      .post('/api/users')
      .set('Cookie', source)
      .send({
        name: helper.name,
        email: helper.email,
        roles: ['agent'],
        password: helper.password,
      })
      .expect(201);
    await http()
      .patch(`/api/users/${made.body.id}`)
      .set('Cookie', source)
      .send({ passwordChangeRequired: false });
    ticket = (
      await http()
        .post('/api/tickets')
        .set('Cookie', source)
        .send({
          type: 'incident',
          title: `VPN down for ${helper.name}`,
          description: `Reported by ${owner.email}`,
        })
        .expect(201)
    ).body;
    await http()
      .post(`/api/tickets/${ticket.number}/comments`)
      .set('Cookie', source)
      .field('body', 'Screenshot attached')
      .attach('files', PNG, 'error.png')
      .expect(201);
  });

  afterAll(async () => {
    delete process.env.TRANSFER_KEY;
    await app?.close();
  });

  it('makes a masked test copy in a new workspace, without emailing anyone', async () => {
    const file = await exportClone('test');
    expect(file.subarray(0, 7).toString()).toBe('FDCLONE');
    const before = await outbox();

    // Unencrypted, so FlowDesk can't tell if it was edited: it must be trusted on purpose.
    const admin = {
      adminName: 'Tess Tester',
      adminEmail: `tess-${tag}@example.com`,
      adminPassword: 'tess-password-123',
    };
    expect(
      (
        await restore(source, file, {
          name: `Test copy ${tag}`,
          ...admin,
        }).expect(400)
      ).body.message,
    ).toMatch(/trust/);
    const res = await restore(source, file, {
      name: `Test copy ${tag}`,
      trust: 'true',
      ...admin,
    }).expect(201);
    expect(res.body).toMatchObject({
      name: `Test copy ${tag}`,
      mode: 'test',
      masked: true,
      files: 1,
    });
    expect(res.body.counts).toMatchObject({
      tickets: 1,
      ticket_comments: 1,
      attachments: 1,
      users: 2,
    });
    expect(await outbox()).toBe(before);

    const tess = await signIn(app, admin.adminEmail, admin.adminPassword);
    const org = await http()
      .get('/api/organisation')
      .set('Cookie', tess)
      .expect(200);
    expect(org.body.name).toBe(`Test copy ${tag}`);

    // Same ticket, same number; the people in it masked everywhere.
    const got = await http()
      .get(`/api/tickets/${ticket.number}`)
      .set('Cookie', tess)
      .expect(200);
    expect(got.body.id).not.toBe(ticket.id);
    expect(got.body.title).toMatch(/^VPN down for Person \d$/);
    expect(got.body.description).toMatch(
      /^Reported by person\d@example\.invalid$/,
    );
    const people = await http()
      .get('/api/users')
      .set('Cookie', tess)
      .expect(200);
    const copied = (
      people.body as { name: string; email: string; active: boolean }[]
    ).filter((u) => u.name.startsWith('Person'));
    expect(copied).toHaveLength(2);
    expect(
      copied.every((u) => !u.active && u.email.endsWith('@example.invalid')),
    ).toBe(true);
    expect(JSON.stringify(people.body)).not.toContain(owner.email);
    // The file came across, readable.
    const comments = await http()
      .get(`/api/tickets/${ticket.number}/comments`)
      .set('Cookie', tess)
      .expect(200);
    const png = comments.body[0].attachments[0];
    const served = await http()
      .get(`/api/tickets/${ticket.number}/attachments/${png.id}`)
      .set('Cookie', tess)
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(Buffer.compare(served.body as Buffer, PNG)).toBe(0);
    // Masked people can't sign in.
    await http()
      .post('/api/auth/sign-in')
      .send({ email: copied[0].email, password: owner.password })
      .expect(401);
    // And the source is untouched.
    expect(
      (
        await http()
          .get(`/api/tickets/${ticket.number}`)
          .set('Cookie', source)
          .expect(200)
      ).body.id,
    ).toBe(ticket.id);
  });

  it('can blank ticket text in a test copy too', async () => {
    const file = await exportClone('test', true);
    const res = await restore(source, file, {
      name: `Blank copy ${tag}`,
      trust: 'true',
      adminEmail: `blank-${tag}@example.com`,
      adminPassword: 'blank-password-123',
    }).expect(201);
    expect(res.body.counts.attachments).toBe(0);
    const cookie = await signIn(
      app,
      `blank-${tag}@example.com`,
      'blank-password-123',
    );
    const got = await http()
      .get(`/api/tickets/${ticket.number}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(got.body).toMatchObject({
      title: `Ticket ${ticket.number}`,
      description: '',
    });
  });

  it('moves a workspace with its passwords, encrypted, only to an instance its people aren’t on', async () => {
    await http()
      .get('/api/clones/export?mode=move')
      .set('Cookie', source)
      .expect(400);
    process.env.TRANSFER_KEY = 'm'.repeat(40);
    const file = await exportClone('move');
    expect(file.includes(Buffer.from(owner.email))).toBe(false);

    const edited = Buffer.from(file);
    edited[edited.length - 5] ^= 0xff;
    expect(
      (await restore(source, edited, { name: `Moved ${tag}` }).expect(400)).body
        .message,
    ).toMatch(/edited, or encrypted with another transfer key/);
    expect(
      (await restore(source, file, { name: `Moved ${tag}` }).expect(409)).body
        .message,
    ).toMatch(/already have accounts/);

    // As if on another server: the source's people aren't here any more.
    await db.execute(
      sql`update users set email = 'gone-' || email where email in (${owner.email}, ${helper.email})`,
    );
    const res = await restore(source, file, { name: `Moved ${tag}` }).expect(
      201,
    );
    expect(res.body).toMatchObject({ mode: 'move', masked: false });

    // Everyone signs in with the password they had.
    const olive = await signIn(app, owner.email, owner.password);
    expect(
      (await http().get('/api/organisation').set('Cookie', olive).expect(200))
        .body.name,
    ).toBe(`Moved ${tag}`);
    expect(
      (
        await http()
          .get(`/api/tickets/${ticket.number}`)
          .set('Cookie', olive)
          .expect(200)
      ).body.title,
    ).toBe(`VPN down for ${helper.name}`);
    await signIn(app, helper.email, helper.password);

    // Without the key, the file can't be opened at all.
    delete process.env.TRANSFER_KEY;
    expect(
      (await restore(source, file, { name: `Again ${tag}` }).expect(400)).body
        .message,
    ).toMatch(/set the same TRANSFER_KEY/);
  });

  it('is for admins, and refuses files that aren’t clones', async () => {
    const admin = await signInAdmin(app);
    await restore(admin, Buffer.from('not a clone'), {
      name: 'Nope',
      trust: 'true',
    }).expect(400);
    await http()
      .post('/api/clones/restore')
      .set('Cookie', admin)
      .field('name', 'No file')
      .expect(400);
    const agent = await signIn(
      app,
      `gone-${helper.email}`,
      helper.password,
    ).catch(() => null);
    if (agent)
      await http()
        .get('/api/clones/export?mode=test')
        .set('Cookie', agent)
        .expect(403);
    const res = await http()
      .get('/api/clones/status')
      .set('Cookie', admin)
      .expect(200);
    expect(res.body).toMatchObject({ transferKey: false });
  });
});
