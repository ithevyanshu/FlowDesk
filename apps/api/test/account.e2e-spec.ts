import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signIn, signInAdmin, type TestUser } from './helpers.js';

describe('Own password and sign-in limits (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
  });

  afterAll(() => app?.close());

  const me = (cookie: string) => http().get('/api/me').set('Cookie', cookie);
  const change = (cookie: string, body: object) => http().post('/api/me/password').set('Cookie', cookie).send(body);

  it("asks for a new password after an admin chose one, and ends the user's other sessions when it changes", async () => {
    const user = await createUser(app, admin);
    const { temporaryPassword } = (await http().post(`/api/users/${user.id}/reset-password`).set('Cookie', admin).expect(200)).body;
    Object.assign(user, { password: temporaryPassword, cookie: await signIn(app, user.email, temporaryPassword) } satisfies Partial<TestUser>);
    expect((await me(user.cookie).expect(200)).body.passwordChangeRequired).toBe(true);
    // Until then it opens nothing else, whatever the web app shows.
    expect((await http().get('/api/tickets').set('Cookie', user.cookie).expect(403)).body.errorCode).toBe('password_change_required');
    const laptop = await signIn(app, user.email, user.password);

    await change(user.cookie, { currentPassword: 'not-my-password', newPassword: 'a-new-password-1' }).expect(400);
    await change(user.cookie, { currentPassword: user.password, newPassword: user.password }).expect(400);
    await change(user.cookie, { currentPassword: user.password, newPassword: 'short' }).expect(400);
    const res = await change(user.cookie, { currentPassword: user.password, newPassword: 'a-new-password-1' }).expect(200);
    expect(res.body.passwordChangeRequired).toBe(false);

    // This browser stays signed in with a new session; the old ones, here and elsewhere, are gone.
    // The response clears the old cookie, then sets the new one: the last wins.
    const fresh = ([] as string[]).concat(res.headers['set-cookie'] ?? []).filter((c) => c.startsWith('__Host-sid=')).at(-1)!.split(';')[0];
    expect((await me(fresh).expect(200)).body.passwordChangeRequired).toBe(false);
    await me(user.cookie).expect(401);
    await me(laptop).expect(401);
    await http().post('/api/auth/sign-in').send({ email: user.email, password: user.password }).expect(401);
    await signIn(app, user.email, 'a-new-password-1');
  });

  it("signs a user out everywhere when an admin resets their password, and asks them to choose again", async () => {
    const user = await createUser(app, admin);
    await http().patch(`/api/users/${user.id}`).set('Cookie', admin).send({ password: 'reset-by-admin-1' }).expect(200);
    await me(user.cookie).expect(401);
    const session = await signIn(app, user.email, 'reset-by-admin-1');
    expect((await me(session).expect(200)).body.passwordChangeRequired).toBe(true);
  });

  it('resets a forgotten password to a new temporary one', async () => {
    const user = await createUser(app, admin);
    const { body } = await http().post(`/api/users/${user.id}/reset-password`).set('Cookie', admin).expect(200);
    await me(user.cookie).expect(401);
    const session = await signIn(app, user.email, body.temporaryPassword);
    expect((await me(session).expect(200)).body.passwordChangeRequired).toBe(true);
    await http().post(`/api/users/${randomUUID()}/reset-password`).set('Cookie', admin).expect(404);
    await http().post(`/api/users/${user.id}/reset-password`).set('Cookie', session).expect(403);
  });

  it('slows down password guessing for one account, without locking out anyone else', async () => {
    const email = `nobody-${randomUUID()}@example.com`;
    const attempt = (who: string) => http().post('/api/auth/sign-in').send({ email: who, password: 'guess-guess-guess' });
    const limit = Number(process.env.SIGNIN_LIMIT);
    for (let i = 0; i < limit; i++) await attempt(email).expect(401);
    await attempt(email).expect(429);
    await attempt(`someone-else-${randomUUID()}@example.com`).expect(401);
    // Each failed attempt hashes on purpose (no timing hint for unknown emails): ~40 of them take a while.
  }, 120_000);
});

describe('Importing pilot users from CSV (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  const http = () => request(app.getHttpServer());
  const tag = randomUUID().slice(0, 8);
  const email = (who: string) => `${who}-${tag}@example.com`;

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
  });

  afterAll(() => app?.close());

  const importCsv = (csv: string, dryRun = false) => http().post('/api/users/import').set('Cookie', admin).send({ csv, dryRun }).expect(200);
  const exists = async (address: string) =>
    ((await http().get('/api/users').set('Cookie', admin).expect(200)).body as { email: string }[]).some((u) => u.email === address);

  it('creates nobody when any line has a problem', async () => {
    const { body } = await importCsv(`name,email,roles\nGood,${email('good')},\nBad,${email('bad')},wizard`);
    expect(body).toMatchObject({ ok: false, created: [], problems: [{ line: 3, message: expect.stringContaining('Unknown role wizard') }] });
    expect(await exists(email('good'))).toBe(false);
  });

  it('checks a file without creating anyone, then creates each account with a temporary password and its group', async () => {
    const csv = `name,email,roles,group\nAsha Agent,${email('asha')},agent,Network Team\nRohan Requester,${email('rohan')},,\nAdmin Again,${process.env.SEED_ADMIN_EMAIL},admin,`;
    const check = (await importCsv(csv, true)).body;
    expect(check).toMatchObject({ ok: true, problems: [], skipped: [{ line: 4 }] });
    expect(check.created.map((c: { email: string; temporaryPassword: string }) => [c.email, c.temporaryPassword])).toEqual([
      [email('asha'), ''],
      [email('rohan'), ''],
    ]);
    expect(await exists(email('asha'))).toBe(false);

    const { body } = await importCsv(csv);
    expect(body.created).toHaveLength(2);
    const asha = body.created[0];
    const session = await signIn(app, asha.email, asha.temporaryPassword);
    const me = (await http().get('/api/me').set('Cookie', session).expect(200)).body;
    expect(me).toMatchObject({ roles: ['agent'], passwordChangeRequired: true });
    const { body: groups } = await http().get('/api/groups').set('Cookie', admin).expect(200);
    const network = groups.find((g: { name: string }) => g.name === 'Network Team');
    expect(network.members.map((m: { name: string }) => m.name)).toContain('Asha Agent');

    // Importing the same file again changes nothing.
    const again = (await importCsv(csv)).body;
    expect(again).toMatchObject({ ok: true, created: [], skipped: [{ line: 2 }, { line: 3 }, { line: 4 }] });
  });
});
