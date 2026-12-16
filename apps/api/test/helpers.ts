import { randomUUID } from 'node:crypto';
import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import { InMemoryDisk, STORAGE_MODULE_OPTIONS } from '@nestjs/storage';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { Role } from '../src/users/user.js';

/**
 * Boots the app as main.ts does, against the local database. Attachments go to
 * an in-memory disk, so tests touch no files and can inspect what was stored.
 */
export async function createApp(attachments = new InMemoryDisk()): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(STORAGE_MODULE_OPTIONS)
    .useValue({ default: 'attachments', disks: { attachments } })
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  app.setGlobalPrefix('api');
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

/** Creates a fresh user through the admin API and returns their id and session cookie. */
export async function createUser(app: INestApplication<App>, adminCookie: string, roles: Role[] = ['requester']) {
  const user = { email: `${roles[0]}-${randomUUID()}@example.com`, name: `Test ${roles.join('/')}`, password: 'test-password-123', roles };
  const { body } = await request(app.getHttpServer()).post('/api/users').set('Cookie', adminCookie).send(user).expect(201);
  return { id: body.id as string, ...user, cookie: await signIn(app, user.email, user.password) };
}
