import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, signIn, signInAdmin, signInFirst } from './helpers.js';

describe('Sign-in and roles (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  const requester = { email: `req-${randomUUID()}@example.com`, name: 'Test Requester', password: 'requester-pass-123' };

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
  });

  afterAll(() => app?.close());

  const http = () => request(app.getHttpServer());

  it('serves the health check without signing in', () => http().get('/api/health').expect(200, { status: 'ok' }));

  it('rejects anonymous requests and wrong passwords', async () => {
    await http().get('/api/me').expect(401);
    await http().post('/api/auth/sign-in').send({ email: process.env.SEED_ADMIN_EMAIL, password: 'wrong' }).expect(401);
  });

  it('lets an admin create a requester, who cannot manage users', async () => {
    const created = await http().post('/api/users').set('Cookie', admin).send(requester).expect(201);
    expect(created.body).toMatchObject({ email: requester.email, roles: ['requester'] });
    expect(created.body).not.toHaveProperty('passwordHash');

    await http().post('/api/users').set('Cookie', admin).send(requester).expect(409);

    const session = await signInFirst(app, requester.email.toUpperCase(), requester.password);
    await http().get('/api/me').set('Cookie', session).expect(200);
    await http().get('/api/users').set('Cookie', session).expect(403);
    await http().post('/api/users').set('Cookie', session).send({ ...requester, email: 'x@example.com' }).expect(403);
  });

  it('validates request bodies', async () => {
    const res = await http().post('/api/users').set('Cookie', admin).send({ email: 'nope', name: '', password: 'short' }).expect(400);
    expect(res.body.message).toHaveLength(3);
  });

  it('refuses cross-site writes with the session cookie', () =>
    http()
      .post('/api/users')
      .set('Cookie', admin)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ ...requester, email: `evil-${randomUUID()}@example.com` })
      .expect(403));

  it('locks out a deactivated user immediately', async () => {
    const user = { ...requester, email: `off-${randomUUID()}@example.com` };
    const { body } = await http().post('/api/users').set('Cookie', admin).send(user).expect(201);
    const session = await signIn(app, user.email, user.password);
    await http().patch(`/api/users/${body.id}`).set('Cookie', admin).send({ active: false }).expect(200);
    await http().get('/api/me').set('Cookie', session).expect(401);
    await http().post('/api/auth/sign-in').send({ email: user.email, password: user.password }).expect(401);
  });

  it('signs out', async () => {
    const session = await signIn(app, requester.email, requester.password);
    await http().post('/api/auth/sign-out').set('Cookie', session).expect(204);
    await http().get('/api/me').set('Cookie', session).expect(401);
  });
});
