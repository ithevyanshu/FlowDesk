import { randomUUID } from 'node:crypto';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { getQueueToken } from '@nestjs/bullmq';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { OutboxRelay } from '@nestjs/outbox';
import type { Queue } from 'bullmq';
import { InMemoryDisk, STORAGE_MODULE_OPTIONS } from '@nestjs/storage';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { EMAILS_QUEUE } from '../src/notifications/email.jobs.js';
import { getDrizzleToken } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import type { Db } from '../src/database/db.js';
import { users } from '../src/database/schema.js';
import type { Role } from '../src/users/user.js';

/**
 * Boots the app as main.ts does, against the local database. Attachments go to
 * an in-memory disk and emails to an in-memory mailbox (`mailbox(app)`), so
 * tests touch no files, send nothing and can inspect both.
 */
export async function createApp(
  attachments = new InMemoryDisk(),
  customize: (builder: TestingModuleBuilder) => TestingModuleBuilder = (b) => b,
): Promise<INestApplication<App>> {
  // Each app counts rate limits on its own, as each had its own memory before limits moved to Redis.
  process.env.RATE_LIMIT_PREFIX = `${process.env.QUEUE_PREFIX ?? 'flowdesk-test'}:rl:${randomUUID()}`;
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(STORAGE_MODULE_OPTIONS)
    .useValue({ default: 'attachments', disks: { attachments } })
    .overrideProvider(MailTransport)
    .useValue(new InMemoryMailTransport());
  const moduleRef = await customize(builder).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: '1mb' });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableCsrfProtection();
  await app.init();
  return app;
}

/** Signs in and returns the session cookie to send back. */
export async function signIn(app: INestApplication<App>, email: string, password: string) {
  const res = await request(app.getHttpServer()).post('/api/auth/sign-in').send({ email, password }).expect(200);
  const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('__Host-sid='));
  expect(cookie).toBeDefined();
  return cookie!.split(';')[0];
}

export const signInAdmin = (app: INestApplication<App>) =>
  signIn(app, process.env.SEED_ADMIN_EMAIL!, process.env.SEED_ADMIN_PASSWORD!);

/** Adds a user to a seeded group by name, as an admin. */
export async function joinGroup(app: INestApplication<App>, adminCookie: string, groupName: string, userId: string) {
  const { body: groups } = await request(app.getHttpServer()).get('/api/groups').set('Cookie', adminCookie).expect(200);
  const group = groups.find((g: { name: string }) => g.name === groupName);
  await request(app.getHttpServer()).put(`/api/groups/${group.id}/members/${userId}`).set('Cookie', adminCookie).expect(204);
  return group.id as string;
}

/** As if they had chosen a password of their own: until then an account opens nothing (account-guard.ts). */
export async function settle(app: INestApplication<App>, email: string) {
  await app.get<Db>(getDrizzleToken()).update(users).set({ passwordChangeRequired: false }).where(eq(users.email, email.toLowerCase()));
}

/** Signs in with a password someone was handed, past the step where they choose their own. */
export async function signInFirst(app: INestApplication<App>, email: string, password: string) {
  await settle(app, email);
  return signIn(app, email, password);
}

/** The link in the newest email to someone, once it has come: these are sent after the answer. */
export async function emailedLink(app: INestApplication<App>, email: string, after = 0) {
  for (const deadline = Date.now() + 5000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 20))) {
    const mails = mailbox(app).filter({ to: email.toLowerCase() });
    if (mails.length > after) return { subject: mails.at(-1)!.subject, token: /[?&]token=([\w.-]+)/.exec(mails.at(-1)!.html ?? '')?.[1], count: mails.length };
  }
  throw new Error(`No email came to ${email}`);
}

export interface NewWorkspace {
  organisation: { name: string; kind: string };
  admin: { name: string; email: string; password: string };
  timeZone?: string;
}

/** Signs up a workspace and follows the link in the email. The answer is its admin's session. */
export async function signUp(app: INestApplication<App>, { admin: { password, ...admin }, ...body }: NewWorkspace): Promise<request.Response> {
  await request(app.getHttpServer()).post('/api/signup').send({ ...body, admin }).expect(202);
  const { token } = await emailedLink(app, admin.email);
  return request(app.getHttpServer()).post('/api/signup/confirm').send({ token, password }).expect(201);
}

/** Creates a fresh user through the admin API and returns their id and session cookie. */
export async function createUser(app: INestApplication<App>, adminCookie: string, roles: Role[] = ['requester']) {
  const user = { email: `${roles[0]}-${randomUUID()}@example.com`, name: `Test ${roles.join('/')}`, password: 'test-password-123', roles };
  const { body } = await request(app.getHttpServer()).post('/api/users').set('Cookie', adminCookie).send(user).expect(201);
  return { id: body.id as string, ...user, cookie: await signInFirst(app, user.email, user.password) };
}

/** The emails the app has sent. */
export const mailbox = (app: INestApplication<App>) => app.get(MailTransport) as InMemoryMailTransport;

/**
 * Sends the notifications of every committed change: hands the outbox's
 * messages on (OUTBOX_RELAY is off in tests), then waits for the email queue.
 */
export async function deliverEmails(app: INestApplication<App>) {
  const relay = app.get(OutboxRelay);
  while ((await relay.runOnce()).claimed > 0);
  const queue = app.get<Queue>(getQueueToken(EMAILS_QUEUE));
  for (const deadline = Date.now() + 15_000; Date.now() < deadline; ) {
    const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'prioritized');
    if (Object.values(counts).every((n) => n === 0)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('The email queue did not drain');
}

export type TestUser = Awaited<ReturnType<typeof createUser>>;
