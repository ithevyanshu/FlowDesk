import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { InMemoryDisk } from '@nestjs/storage';
import { CloneRefreshService } from '../src/cloning/refresh.service.js';
import type { Db } from '../src/database/db.js';
import { createApp, signIn, signInAdmin, settle, signUp } from './helpers.js';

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
  const disk = new InMemoryDisk();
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
    app = await createApp(disk);
    db = app.get<Db>(getDrizzleToken());
    const res = await signUp(app, {
        organisation: { name: `Source ${tag}`, kind: 'company' },
        admin: owner,
        timeZone: 'Asia/Kolkata',
      });
    source = cookieOf(res);
    // Someone else, a ticket mentioning them, a reply with a file.
    await http()
      .post('/api/users')
      .set('Cookie', source)
      .send({
        name: helper.name,
        email: helper.email,
        roles: ['agent'],
        password: helper.password,
      })
      .expect(201);
    await settle(app, helper.email);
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

  it('takes no plan or limits from the file', async () => {
    await db.execute(sql`update organisations set plan = 'enterprise', rate_limits = '{"apiPerMinute": 99999}' where name = ${`Source ${tag}`}`);
    const file = await exportClone('test');
    await db.execute(sql`update organisations set plan = 'standard', rate_limits = '{}' where name = ${`Source ${tag}`}`);
    const name = `Limits ${tag}`;
    await restore(source, file, { name, trust: 'true', adminName: 'Lim', adminEmail: `lim-${tag}@example.com`, adminPassword: 'limits-password-1' }).expect(201);
    const { rows } = await db.execute<{ plan: string; rate_limits: unknown }>(sql`select plan, rate_limits from organisations where name = ${name}`);
    expect(rows[0].plan).not.toBe('enterprise');
    expect(JSON.stringify(rows[0].rate_limits ?? {})).not.toContain('99999');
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

  it('refreshes an existing workspace from a clone, keeping its admins and branding, and undoes it', async () => {
    process.env.SECRETS_KEY = 's'.repeat(64);
    const send = (
      path: string,
      cookie: string,
      file: Buffer,
      fields: Record<string, string>,
    ) => {
      let req = http()
        .post(path)
        .set('Cookie', cookie)
        .attach('file', file, 'w.flowdesk-clone');
      for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
      return req;
    };
    // The workspace to refresh: its admin, someone else, a ticket, a brand name.
    const tara = {
      name: `Tara Target ${tag}`,
      email: `tara-${tag}@example.com`,
      password: 'tara-password-123',
    };
    const name = `Target ${tag}`;
    const made = await signUp(app, {
        organisation: { name, kind: 'company' },
        admin: tara,
        timeZone: 'Asia/Kolkata',
      });
    const target = cookieOf(made);
    const uma = {
      name: `Uma User ${tag}`,
      email: `uma-${tag}@example.com`,
      roles: ['requester'],
      password: 'uma-password-12345',
    };
    const umaRow = await http()
      .post('/api/users')
      .set('Cookie', target)
      .send(uma)
      .expect(201);
    await db.execute(
      sql`update users set password_change_required = false where id = ${umaRow.body.id}`,
    );
    const old = (
      await http()
        .post('/api/tickets')
        .set('Cookie', target)
        .send({ type: 'incident', title: 'Printer jammed' })
        .expect(201)
    ).body as { id: string; number: string };
    const { rows: orgRows } = await db.execute<{ id: string }>(
      sql`update organisations set brand_name = 'Test desk' where name = ${name} returning id`,
    );
    const targetOrg = orgRows[0].id;

    const file = await exportClone('test');
    // A wrong name, an untrusted file and a missing key are refused, and nothing changes.
    expect(
      (
        await send('/api/clones/refresh', target, file, {
          confirm: 'Target',
          trust: 'true',
        }).expect(400)
      ).body.message,
    ).toMatch(/to confirm/);
    expect(
      (
        await send('/api/clones/refresh', target, file, {
          confirm: name,
        }).expect(400)
      ).body.message,
    ).toMatch(/trust/);
    const secrets = process.env.SECRETS_KEY;
    delete process.env.SECRETS_KEY;
    expect(
      (
        await send('/api/clones/refresh', target, file, {
          confirm: name,
          trust: 'true',
        }).expect(400)
      ).body.message,
    ).toMatch(/SECRETS_KEY/);
    process.env.SECRETS_KEY = secrets;
    expect(
      (
        await http()
          .get(`/api/tickets/${old.number}`)
          .set('Cookie', target)
          .expect(200)
      ).body.title,
    ).toBe('Printer jammed');

    const before = await outbox();
    const res = await send('/api/clones/refresh', target, file, {
      confirm: name,
      trust: 'true',
    }).expect(201);
    expect(res.body).toMatchObject({
      kept: { people: 1, branding: true },
      counts: { tickets: 1, attachments: 1, users: 2 },
    });
    expect(await outbox()).toBe(before);

    // Tara is still signed in; the workspace keeps its id, name and brand; the rest is the clone.
    const org = await http()
      .get('/api/organisation')
      .set('Cookie', target)
      .expect(200);
    expect(org.body).toMatchObject({
      id: targetOrg,
      name,
      brandName: 'Test desk',
    });
    const got = await http()
      .get(`/api/tickets/${ticket.number}`)
      .set('Cookie', target)
      .expect(200);
    expect(got.body.title).toMatch(/^VPN down for Person \d$/);
    expect(got.body.id).not.toBe(old.id);
    const people = (
      await http().get('/api/users').set('Cookie', target).expect(200)
    ).body as { email: string }[];
    expect(people.map((p) => p.email)).toContain(tara.email);
    expect(people.map((p) => p.email)).not.toContain(uma.email);
    await http()
      .post('/api/auth/sign-in')
      .send({ email: uma.email, password: uma.password })
      .expect(401);
    const comments = await http()
      .get(`/api/tickets/${ticket.number}/comments`)
      .set('Cookie', target)
      .expect(200);
    const png = comments.body[0].attachments[0];
    const served = await http()
      .get(`/api/tickets/${ticket.number}/attachments/${png.id}`)
      .set('Cookie', target)
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(Buffer.compare(served.body as Buffer, PNG)).toBe(0);

    // The backup puts it all back, with the same ids.
    const backups = (
      await http().get('/api/clones/backups').set('Cookie', target).expect(200)
    ).body as { id: string; canUndo: boolean }[];
    expect(backups).toHaveLength(1);
    expect(backups[0].canUndo).toBe(true);
    await http()
      .post(`/api/clones/backups/${backups[0].id}/undo`)
      .set('Cookie', target)
      .send({ confirm: 'nope' })
      .expect(400);
    await http()
      .post(`/api/clones/backups/${backups[0].id}/undo`)
      .set('Cookie', target)
      .send({ confirm: name })
      .expect(201);
    const back = await http()
      .get(`/api/tickets/${old.number}`)
      .set('Cookie', target)
      .expect(200);
    expect(back.body).toMatchObject({ id: old.id, title: 'Printer jammed' });
    await signIn(app, uma.email, uma.password);
    expect(
      (
        await http()
          .get('/api/clones/backups')
          .set('Cookie', target)
          .expect(200)
      ).body[0],
    ).toMatchObject({ canUndo: false });
    await http()
      .post(`/api/clones/backups/${backups[0].id}/undo`)
      .set('Cookie', target)
      .send({ confirm: name })
      .expect(404);
    // Only admins.
    const umaCookie = await signIn(app, uma.email, uma.password);
    await send('/api/clones/refresh', umaCookie, file, {
      confirm: name,
      trust: 'true',
    }).expect(403);
    // A backup goes by itself after 7 days, file and all, without anyone opening the page.
    const refreshed = await send('/api/clones/refresh', target, file, {
      confirm: name,
      trust: 'true',
    }).expect(201);
    const { id } = refreshed.body.backup as { id: string };
    const { rows: kept } = await db.execute<{ key: string }>(
      sql`select storage_key as key from clone_backups where id = ${id}`,
    );
    const rowsLeft = async () =>
      (
        await db.execute<{ n: number }>(
          sql`select count(*)::int as n from clone_backups where org_id = ${targetOrg}`,
        )
      ).rows[0].n;
    const refreshes = app.get(CloneRefreshService);
    const days = (n: number) => new Date(Date.now() + n * 86_400_000);
    await refreshes.prune(days(6.9));
    expect(await disk.exists(kept[0].key)).toBe(true);
    expect(await rowsLeft()).toBe(2);
    // A file that can't be deleted keeps its row, so the next run tries again.
    const failing = vi
      .spyOn(disk, 'delete')
      .mockRejectedValue(new Error('disk is read-only'));
    expect(await refreshes.prune(days(7.1))).toBe(0);
    failing.mockRestore();
    expect(await rowsLeft()).toBe(2);
    expect(await refreshes.prune(days(7.1))).toBeGreaterThanOrEqual(2);
    expect(await disk.exists(kept[0].key)).toBe(false);
    expect(await rowsLeft()).toBe(0);
  });

  it('leaves employee records and the HR role behind, and won’t refresh a workspace that has them', async () => {
    process.env.SECRETS_KEY = 's'.repeat(64);
    const as = (method: 'get' | 'patch' | 'post', path: string, body?: object) =>
      http()[method](`/api${path}`).set('Cookie', source).send(body);
    const me = (await as('get', '/me').expect(200)).body as { id: string };
    await as('patch', '/organisation', {
      hrEnabled: true,
      firstHrUserId: me.id,
    }).expect(200);
    await as('post', '/hr/employees', { name: `Pat ${tag}` }).expect(201);
    for (const mode of ['test', 'move'] as const) {
      const name = `HR copy ${mode} ${tag}`;
      if (mode === 'move') process.env.TRANSFER_KEY = 't'.repeat(64);
      const file = await exportClone(mode);
      if (mode === 'move')
        await db.execute(
          sql`update users set email = 'moved-' || email where email like ${'%' + tag + '%'}`,
        );
      await restore(await signInAdmin(app), file, {
        name,
        trust: 'true',
        ...(mode === 'test' && {
          adminName: 'Ada',
          adminEmail: `ada-hr-${tag}@example.com`,
          adminPassword: 'ada-password-1234',
        }),
      }).expect(201);
      const { rows } = await db.execute<Record<string, unknown>>(
        sql`select o.hr_enabled, o.employee_counter,
          (select count(*)::int from employees e where e.org_id = o.id) as employees,
          (select count(*)::int from users u where u.org_id = o.id and 'hr' = any(u.roles)) as hr,
          (select count(*)::int from users u where u.org_id = o.id) > 1 as people
          from organisations o where o.name = ${name}`,
      );
      expect(rows).toEqual([
        {
          hr_enabled: false,
          employee_counter: 1000,
          employees: 0,
          hr: 0,
          people: true,
        },
      ]);
      if (mode === 'test') {
        const refused = await http()
          .post('/api/clones/refresh')
          .set('Cookie', source)
          .attach('file', file, 'w.flowdesk-clone')
          .field('confirm', `Source ${tag}`)
          .field('trust', 'true')
          .expect(409);
        expect(refused.body.message).toMatch(/employee records/);
      }
    }
  });
});
