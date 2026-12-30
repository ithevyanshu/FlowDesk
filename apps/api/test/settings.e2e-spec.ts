import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin } from './helpers.js';

describe('User settings (e2e)', () => {
  let app: INestApplication<App>;
  let alice: Awaited<ReturnType<typeof createUser>>;
  let bob: Awaited<ReturnType<typeof createUser>>;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    const admin = await signInAdmin(app);
    [alice, bob] = await Promise.all([createUser(app, admin), createUser(app, admin, ['agent'])]);
  });

  afterAll(() => app?.close());

  it('saves, replaces and deletes a setting', async () => {
    expect((await http().get('/api/me/settings/dashboards').set('Cookie', alice.cookie).expect(200)).body).toEqual({ value: null });

    const first = { active: 'main', list: [{ id: 'main', name: 'Service desk', widgets: null }] };
    await http().put('/api/me/settings/dashboards').set('Cookie', alice.cookie).send({ value: first }).expect(204);
    expect((await http().get('/api/me/settings/dashboards').set('Cookie', alice.cookie).expect(200)).body).toEqual({ value: first });

    const second = { ...first, active: 'x' };
    await http().put('/api/me/settings/dashboards').set('Cookie', alice.cookie).send({ value: second }).expect(204);
    await http().put('/api/me/settings/layout.main').set('Cookie', alice.cookie).send({ value: { order: ['a'] } }).expect(204);
    expect((await http().get('/api/me/settings').set('Cookie', alice.cookie).expect(200)).body).toEqual({ dashboards: second, 'layout.main': { order: ['a'] } });

    await http().delete('/api/me/settings/layout.main').set('Cookie', alice.cookie).expect(204);
    expect((await http().get('/api/me/settings/layout.main').set('Cookie', alice.cookie).expect(200)).body).toEqual({ value: null });
  });

  it("keeps each user's settings to themselves", async () => {
    await http().put('/api/me/settings/widgets').set('Cookie', alice.cookie).send({ value: ['alice only'] }).expect(204);
    expect((await http().get('/api/me/settings/widgets').set('Cookie', bob.cookie).expect(200)).body).toEqual({ value: null });
    expect((await http().get('/api/me/settings').set('Cookie', bob.cookie).expect(200)).body).toEqual({});
  });

  it('needs a signed-in user', async () => {
    await http().get('/api/me/settings').expect(401);
    await http().put('/api/me/settings/dashboards').send({ value: 1 }).expect(401);
  });

  it('rejects bad names, missing values and oversized values', async () => {
    await http().put('/api/me/settings/Bad%20Name').set('Cookie', alice.cookie).send({ value: 1 }).expect(400);
    await http().put('/api/me/settings/dashboards').set('Cookie', alice.cookie).send({}).expect(400);
    await http().put('/api/me/settings/dashboards').set('Cookie', alice.cookie).send({ value: 'x'.repeat(100_001) }).expect(400);
  });

  it('holds only so many, and so much, for one person', async () => {
    const put = (key: string, value: unknown) => http().put(`/api/me/settings/${key}`).set('Cookie', bob.cookie).send({ value });
    const big = 'x'.repeat(99_000);
    for (let i = 0; i < 20; i++) await put(`big.${i}`, big).expect(204);
    expect((await put('big.20', big).expect(400)).body.message).toContain('2 MB');
    // What's there can still be replaced, and deleting makes room.
    await put('big.0', 'small').expect(204);
    await put('big.20', big).expect(204);
    for (let i = 21; i < 200; i += 30) await Promise.all(Array.from({ length: Math.min(30, 200 - i) }, (_, n) => put(`big.${i + n}`, 1).expect(204)));
    await put('one.more', 1).expect(400);
    await put('big.5', 2).expect(204);
    await http().delete('/api/me/settings/big.5').set('Cookie', bob.cookie).expect(204);
    await put('one.more', 1).expect(204);
  });
});
