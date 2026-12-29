import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { createApp, createUser, type TestUser } from './helpers.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
export interface HrPerson extends TestUser {
  number: string;
  employeeId: string;
}

/**
 * A workspace of its own with HR on: an admin with no employee record, an HR person, and
 * boss > lead > worker, with a colleague elsewhere. All made up.
 */
export async function hrWorkspace() {
  const keyBefore = process.env.SECRETS_KEY;
  process.env.SECRETS_KEY = randomBytes(32).toString('base64');
  const app: INestApplication<App> = await createApp();
  const db: Db = app.get(getDrizzleToken());
  const run = randomUUID().slice(0, 8);
  const http = () => request(app.getHttpServer());
  const send = (method: Method, path: string, body: object | undefined, cookie: string) => http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const get = (path: string, cookie: string) => http().get(`/api${path}`).set('Cookie', cookie);
  const signedUp = await http()
    .post('/api/signup')
    .send({ organisation: { name: `HR ${run}`, kind: 'company' }, admin: { name: 'HR Admin', email: `hr-admin-${run}@example.com`, password: 'people-password-123' }, timeZone: 'Asia/Kolkata' })
    .expect(201);
  const admin = ([] as string[])
    .concat(signedUp.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-sid='))!
    .split(';')[0];
  const [hrUser, bossUser, leadUser, workerUser, colleagueUser] = await Promise.all([0, 1, 2, 3, 4].map(() => createUser(app, admin)));
  await send('patch', '/organisation', { hrEnabled: true, firstHrUserId: hrUser.id }, admin).expect(200);
  const employ = async (user: TestUser, name: string, body: object = {}): Promise<HrPerson> => {
    const { body: made } = await send('post', '/hr/employees', { name: `${name} ${run}`, userId: user.id, joinedOn: '2020-01-06', ...body }, hrUser.cookie).expect(201);
    return Object.assign(user, { number: made.number, employeeId: made.id });
  };
  const hr = await employ(hrUser, 'Hr');
  const boss = await employ(bossUser, 'Boss');
  const lead = await employ(leadUser, 'Lead', { manager: boss.number });
  const worker = await employ(workerUser, 'Worker', { manager: lead.number });
  const colleague = await employ(colleagueUser, 'Colleague');
  const me = (await get('/me', admin)).body;
  return {
    app, db, run, http, send, get, admin, orgId: me.orgId as string, adminId: me.id as string, hr, boss, lead, worker, colleague, employ,
    close: async () => {
      if (keyBefore === undefined) delete process.env.SECRETS_KEY;
      else process.env.SECRETS_KEY = keyBefore;
      await app.close();
    },
  };
}
export type HrWorkspace = Awaited<ReturnType<typeof hrWorkspace>>;

export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
export const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The first such weekday (0 Sunday) at least a week from now. */
export function next(weekday: number) {
  let day = plus(today(), 7);
  while (new Date(`${day}T00:00:00Z`).getUTCDay() !== weekday) day = plus(day, 1);
  return day;
}
