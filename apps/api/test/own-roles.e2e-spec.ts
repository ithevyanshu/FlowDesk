import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser } from './helpers.js';

describe('Admins changing their own roles (e2e)', () => {
  let app: INestApplication<App>;
  let owner: string;
  let ownerId: string;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) => ([] as string[]).concat(res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');

  beforeAll(async () => {
    app = await createApp();
    // A workspace of its own, so its admins are known: just the owner.
    const res = await http()
      .post('/api/signup')
      .send({
        organisation: { name: `Roles ${randomUUID().slice(0, 8)}`, kind: 'company' },
        admin: { name: 'Owner', email: `owner-${randomUUID()}@example.com`, password: 'test-password-123' },
        timeZone: 'Asia/Kolkata',
      })
      .expect(201);
    owner = cookieOf(res);
    ownerId = res.body.id;
  });

  afterAll(() => app?.close());

  const setRoles = (roles: string[]) => http().patch(`/api/users/${ownerId}`).set('Cookie', owner).send({ roles });

  it('add and remove their own roles', async () => {
    expect((await setRoles(['admin', 'agent', 'list_editor']).expect(200)).body.roles).toEqual(expect.arrayContaining(['admin', 'list_editor']));
    expect((await setRoles(['admin', 'agent']).expect(200)).body.roles).not.toContain('list_editor');
  });

  it('keep at least one admin in the workspace', async () => {
    const refused = await setRoles(['agent']).expect(400);
    expect(refused.body.message).toContain('only admin');
    const second = await createUser(app, owner, ['admin']);
    expect(second.id).toBeTruthy();
    expect((await setRoles(['agent']).expect(200)).body.roles).toEqual(['agent']);
  });
});
