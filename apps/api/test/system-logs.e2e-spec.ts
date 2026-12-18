import { randomUUID } from 'node:crypto';
import { Logger, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { SystemLogger } from '../src/system-logs/system-logger.js';
import { withOrg } from '../src/tenancy/tenant.js';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { Db as DbType } from '../src/database/db.js';
import { createApp, signIn } from './helpers.js';

const Db = getDrizzleToken();

const cookieOf = (res: request.Response) =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-sid='))!
    .split(';')[0];

describe('System logs (e2e)', () => {
  let app: INestApplication<App>;
  const tag = randomUUID().slice(0, 8);
  const http = () => request(app.getHttpServer());
  const workspace = async (name: string) => {
    const admin = {
      name: `Admin ${name}`,
      email: `logs-${name.toLowerCase()}-${tag}@example.com`,
      password: 'logs-password-1234',
    };
    const res = await http()
      .post('/api/signup')
      .send({
        organisation: { name: `${name} ${tag}`, kind: 'company' },
        admin,
        timeZone: 'Asia/Kolkata',
      })
      .expect(201);
    const cookie = cookieOf(res);
    const org = (
      await http().get('/api/organisation').set('Cookie', cookie).expect(200)
    ).body as { id: string };
    return { cookie, email: admin.email, org: org.id };
  };
  const list = (cookie: string, query = '') =>
    http().get(`/api/system-logs${query}`).set('Cookie', cookie);

  beforeAll(async () => {
    delete process.env.SYSTEM_LOG_ADMINS;
    app = await createApp();
    app.useLogger(app.get(SystemLogger));
  });

  afterAll(async () => {
    delete process.env.SYSTEM_LOG_ADMINS;
    await app?.close();
  });

  it('keeps warnings and errors, each workspace seeing its own, and server-wide ones for instance admins', async () => {
    const a = await workspace('Alpha');
    const b = await workspace('Beta');
    withOrg(a.org, () => new Logger('Mailbox').warn(`Alpha inbox full ${tag}`));
    withOrg(b.org, () => new Logger('Mailbox').warn(`Beta inbox full ${tag}`));
    new Logger('Mailer').error(
      `SMTP refused ${tag}`,
      `Error: SMTP refused\n    at send (mail.ts:1:1)`,
    );
    new Logger('Quiet').log(`Just chatting ${tag}`);
    await app.get(SystemLogger).flush();

    const mine = (await list(a.cookie, `?q=${tag}`).expect(200)).body as {
      scope: string;
      entries: { message: string; level: string; workspace: string }[];
    };
    expect(mine.scope).toBe('workspace');
    expect(mine.entries.map((e) => e.message)).toEqual([
      `Alpha inbox full ${tag}`,
    ]);
    expect(mine.entries[0]).toMatchObject({
      level: 'warn',
      context: 'Mailbox',
      workspace: `Alpha ${tag}`,
    });

    // Listed in SYSTEM_LOG_ADMINS: everything, server-wide entries and stacks included; "log" isn't stored.
    process.env.SYSTEM_LOG_ADMINS = ` other@example.com, ${a.email.toUpperCase()} `;
    const all = (await list(a.cookie, `?q=${tag}`).expect(200)).body as {
      scope: string;
      entries: {
        message: string;
        stack: string | null;
        workspace: string | null;
      }[];
    };
    expect(all.scope).toBe('instance');
    expect(
      all.entries.map((e) => e.message).sort((x, y) => x.localeCompare(y)),
    ).toEqual([
      `Alpha inbox full ${tag}`,
      `Beta inbox full ${tag}`,
      `SMTP refused ${tag}`,
    ]);
    const smtp = all.entries.find((e) => e.message.startsWith('SMTP'))!;
    expect(smtp).toMatchObject({ workspace: null });
    expect(smtp.stack).toContain('at send');

    // Filters and pages.
    const errors = (await list(a.cookie, `?q=${tag}&level=error`).expect(200))
      .body as { entries: unknown[] };
    expect(errors.entries).toHaveLength(1);
    const first = (await list(a.cookie, `?q=${tag}&limit=2`).expect(200))
      .body as { entries: { id: number }[]; next: number };
    expect(first.entries).toHaveLength(2);
    const rest = (
      await list(a.cookie, `?q=${tag}&limit=2&before=${first.next}`).expect(200)
    ).body as { entries: unknown[]; next: number | null };
    expect(rest).toMatchObject({ next: null });
    expect(rest.entries).toHaveLength(1);
    await list(a.cookie, '?level=loud').expect(400);
  });

  it('is for admins', async () => {
    const a = await workspace('Gamma');
    const res = await http()
      .post('/api/users')
      .set('Cookie', a.cookie)
      .send({
        name: 'Rita Requester',
        email: `rita-${tag}@example.com`,
        roles: ['requester'],
        password: 'rita-password-1234',
      })
      .expect(201);
    await app
      .get<DbType>(Db)
      .execute(
        sql`update users set password_change_required = false where id = ${res.body.id}`,
      );
    const rita = await signIn(
      app,
      `rita-${tag}@example.com`,
      'rita-password-1234',
    );
    await list(rita).expect(403);
    await http().get('/api/system-logs').expect(401);
  });
});
