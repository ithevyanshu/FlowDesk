import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, emailedLink, mailbox, signIn, signInFirst, signUp } from './helpers.js';

/** The code an authenticator app shows for a secret, `ahead` steps of 30 seconds from now. */
function codeFor(secret: string, ahead = 0) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + ahead));
  const mac = createHmac('sha1', key).update(step).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const cookieOf = (res: request.Response) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).filter((c) => c.startsWith('__Host-sid=')).at(-1)!.split(';')[0];

describe('Keeping accounts to their owners (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  const key = process.env.SECRETS_KEY;
  const run = randomUUID().slice(0, 8);
  const owner = { name: 'Olive Owner', email: `owner-${run}@example.com`, password: 'owner-password-123' };
  const http = () => request(app.getHttpServer());
  const get = (path: string, cookie: string) => http().get(`/api${path}`).set('Cookie', cookie);
  const send = (method: 'post' | 'patch' | 'delete', path: string, cookie: string, body?: object) => http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const trySignIn = (email: string, password: string) => http().post('/api/auth/sign-in').send({ email, password });
  const token = async (cookie: string) => (await send('post', '/tokens', cookie, { name: 'Laptop', access: 'write' }).expect(201)).body as { id: string; token: string };
  const useToken = (secret: string) =>
    http()
      .post('/api/mcp')
      .set('Authorization', `Bearer ${secret}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });

  beforeAll(async () => {
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    app = await createApp();
    admin = cookieOf(await signUp(app, { organisation: { name: `Accounts ${run}`, kind: 'company' }, admin: owner }));
  });

  afterAll(async () => {
    await app?.close();
    if (key === undefined) delete process.env.SECRETS_KEY;
    else process.env.SECRETS_KEY = key;
  });

  describe('a forgotten password', () => {
    it('is replaced from a link that works once, and says nothing about who has an account', async () => {
      const user = await createUser(app, admin);
      const secret = await token(user.cookie);
      await useToken(secret.token).expect(200);
      const known = await http().post('/api/auth/forgot-password').send({ email: user.email }).expect(202);
      const unknown = await http().post('/api/auth/forgot-password').send({ email: `nobody-${run}@example.com` }).expect(202);
      expect(known.body).toEqual(unknown.body);
      const link = await emailedLink(app, user.email);
      // Nothing changes until it's used.
      await get('/me', user.cookie).expect(200);
      const reset = (password: string) => http().post('/api/auth/reset-password').send({ token: link.token, password });
      await reset('short').expect(400);
      await reset('a-password-of-mine-1').expect(200);
      await reset('someone-elses-turn-1').expect(400);
      await get('/me', user.cookie).expect(401);
      await useToken(secret.token).expect(401);
      await trySignIn(user.email, user.password).expect(401);
      await signIn(app, user.email, 'a-password-of-mine-1');
      mailbox(app).assertNotSent({ to: `nobody-${run}@example.com` });
    });

    it('isn’t a way in for an account that’s switched off', async () => {
      const user = await createUser(app, admin);
      await send('patch', `/users/${user.id}`, admin, { active: false }).expect(200);
      const other = await createUser(app, admin);
      for (const { email } of [user, other]) await http().post('/api/auth/forgot-password').send({ email }).expect(202);
      await emailedLink(app, other.email);
      mailbox(app).assertNotSent({ to: user.email });
    });
  });

  it('ends someone’s access tokens with their password, and gives every token an end', async () => {
    const user = await createUser(app, admin);
    const { token: secret } = await token(user.cookie);
    await send('post', `/users/${user.id}/reset-password`, admin).expect(200);
    await useToken(secret).expect(401);
    const mine = await createUser(app, admin);
    await send('post', '/tokens', mine.cookie, { name: 'For ever', access: 'read', expiresInDays: null }).expect(400);
    const { id, token: second } = await token(mine.cookie);
    expect((await get(`/users/${mine.id}/sign-in`, admin).expect(200)).body).toMatchObject({ twoStep: false, tokens: [{ id, name: 'Laptop', expiresAt: expect.any(String) }] });
    await get(`/users/${mine.id}/sign-in`, user.cookie).expect(401);
    await send('delete', `/users/${mine.id}/tokens/${id}`, admin).expect(204);
    await useToken(second).expect(401);
    const third = await token(mine.cookie);
    await send('post', '/me/password', mine.cookie, { currentPassword: mine.password, newPassword: 'a-password-of-mine-2' }).expect(200);
    await useToken(third.token).expect(401);
  });

  it('never shows someone who manages people another person’s password', async () => {
    const pat = await createUser(app, admin, ['people_admin']);
    const person = { name: 'New Person', email: `new-${run}@example.com`, roles: ['requester'] };
    await send('post', '/users', pat.cookie, { ...person, password: 'i-know-this-one-1' }).expect(403);
    const { body } = await send('post', '/users', pat.cookie, person).expect(201);
    expect(body.linkSent).toBe(true);
    const link = await emailedLink(app, person.email);
    await send('patch', `/users/${body.id}`, pat.cookie, { password: 'i-know-this-one-1' }).expect(403);
    await send('post', `/users/${body.id}/reset-password`, pat.cookie, { by: 'temporary' }).expect(403);
    expect((await send('post', `/users/${body.id}/reset-password`, pat.cookie, { by: 'email' }).expect(200)).body).toEqual({ sentTo: person.email });
    await http().post('/api/auth/reset-password').send({ token: link.token, password: 'only-i-know-this-1' }).expect(200);
    expect((await get('/me', await signIn(app, person.email, 'only-i-know-this-1')).expect(200)).body.passwordChangeRequired).toBe(false);

    const csv = `name,email,roles\nFrom File,file-${run}@example.com,requester`;
    const imported = await send('post', '/users/import', pat.cookie, { csv, passwords: 'temporary' }).expect(200);
    expect(imported.body.created).toMatchObject([{ temporaryPassword: null }]);
    await emailedLink(app, `file-${run}@example.com`);

    // Nor act on anyone who can do more than them, or make someone who can.
    const manager = await createUser(app, admin, ['manager']);
    await send('post', `/users/${manager.id}/reset-password`, pat.cookie, { by: 'email' }).expect(403);
    await send('patch', `/users/${body.id}`, pat.cookie, { roles: ['manager'] }).expect(403);
    const above = await send('post', '/users/import', pat.cookie, { csv: `name,email,roles\nBoss,boss-${run}@example.com,manager` }).expect(200);
    expect(above.body).toMatchObject({ ok: false, problems: [{ message: expect.stringContaining('Only an admin') }] });
  });

  describe('two-step sign-in', () => {
    it('asks for a code after the password, and until then opens nothing', async () => {
      const user = await createUser(app, admin);
      const other = await signIn(app, user.email, user.password);
      await send('post', '/me/two-step/start', user.cookie, { password: 'not-it' }).expect(400);
      const { secret } = (await send('post', '/me/two-step/start', user.cookie, { password: user.password }).expect(200)).body;
      // Not on yet: a code from the app proves it works.
      await signIn(app, user.email, user.password);
      await send('post', '/me/two-step/confirm', user.cookie, { code: codeFor(secret, 40) }).expect(400);
      const on = await send('post', '/me/two-step/confirm', user.cookie, { code: codeFor(secret, -1) }).expect(200);
      const here = cookieOf(on);
      expect(on.body.recoveryCodes).toHaveLength(10);
      await get('/me', here).expect(200);
      await get('/me', other).expect(401);

      const first = await trySignIn(user.email, user.password).expect(200);
      expect(first.body).toEqual({ twoStep: true });
      const pending = cookieOf(first);
      await get('/me', pending).expect(401);
      await get('/tickets', pending).expect(401);
      await send('post', '/auth/two-step', pending, { code: codeFor(secret, 40) }).expect(401);
      const done = await send('post', '/auth/two-step', pending, { code: codeFor(secret) }).expect(200);
      expect(done.body.email).toBe(user.email);
      await get('/me', cookieOf(done)).expect(200);

      // A recovery code works once, and a new password doesn't switch the second step off.
      const recover = async () => send('post', '/auth/two-step', cookieOf(await trySignIn(user.email, user.password).expect(200)), { code: on.body.recoveryCodes[0] });
      expect((await recover()).status).toBe(200);
      expect((await recover()).status).toBe(401);
      const changed = await send('post', '/me/password', here, { currentPassword: user.password, newPassword: 'a-password-of-mine-3' }).expect(200);
      await get('/me', cookieOf(changed)).expect(200);
      expect((await trySignIn(user.email, 'a-password-of-mine-3').expect(200)).body).toEqual({ twoStep: true });

      // Without the server's key the second step can't be checked, so the password alone is refused.
      const saved = process.env.SECRETS_KEY;
      delete process.env.SECRETS_KEY;
      await trySignIn(user.email, 'a-password-of-mine-3').expect(503);
      process.env.SECRETS_KEY = saved;

      // Lost the phone and the codes: an admin resets it.
      await send('post', `/users/${user.id}/two-step/reset`, admin).expect(204);
      await get('/me', cookieOf(changed)).expect(401);
      await signIn(app, user.email, 'a-password-of-mine-3');
    });

    it('stops guesses at the code', async () => {
      const user = await createUser(app, admin);
      const { secret } = (await send('post', '/me/two-step/start', user.cookie, { password: user.password }).expect(200)).body;
      await send('post', '/me/two-step/confirm', user.cookie, { code: codeFor(secret, -1) }).expect(200);
      const pending = cookieOf(await trySignIn(user.email, user.password).expect(200));
      for (let i = 0; i < 5; i++) await send('post', '/auth/two-step', pending, { code: codeFor(secret, 40 + i) }).expect(401);
      await send('post', '/auth/two-step', pending, { code: codeFor(secret) }).expect(401);
    });

    it('can be asked of everyone who can do much here, by an admin who has it', async () => {
      const agent = await createUser(app, admin, ['agent']);
      const manager = await createUser(app, admin, ['manager']);
      const { token: secretToken } = await token(manager.cookie);
      await send('patch', '/organisation', agent.cookie, { twoStep: 'everyone' }).expect(403);
      expect((await send('patch', '/organisation', admin, { twoStep: 'privileged' }).expect(400)).body.message).toContain('yourself first');
      const { secret } = (await send('post', '/me/two-step/start', admin, { password: owner.password }).expect(200)).body;
      admin = cookieOf(await send('post', '/me/two-step/confirm', admin, { code: codeFor(secret, -1) }).expect(200));
      await send('patch', '/organisation', admin, { twoStep: 'privileged' }).expect(200);

      await get('/tickets', agent.cookie).expect(200);
      expect((await get('/tickets', manager.cookie).expect(403)).body.errorCode).toBe('two_step_required');
      await useToken(secretToken).expect(401);
      expect((await get('/me', manager.cookie).expect(200)).body.twoStepRequired).toBe(true);
      expect((await trySignIn(manager.email, manager.password).expect(200)).body.twoStepRequired).toBe(true);
      const theirs = (await send('post', '/me/two-step/start', manager.cookie, { password: manager.password }).expect(200)).body.secret;
      const cookie = cookieOf(await send('post', '/me/two-step/confirm', manager.cookie, { code: codeFor(theirs, -1) }).expect(200));
      await get('/tickets', cookie).expect(200);
      expect((await get('/me', cookie).expect(200)).body.twoStepRequired).toBe(false);
      await useToken(secretToken).expect(200);
      // It stays on while the workspace asks for it.
      await send('post', '/me/two-step/off', cookie, { password: manager.password }).expect(400);
      await send('patch', '/organisation', admin, { twoStep: 'optional' }).expect(200);
      await send('post', '/me/two-step/off', cookie, { password: manager.password }).expect(204);
      await signInFirst(app, manager.email, manager.password);
    });
  });
});
