import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { FakeModel } from '@nestjs/ai/testing';
import { InMemoryDisk } from '@nestjs/storage';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ModelFactory } from '../src/assistant/model-factory.js';
import type { Db } from '../src/database/db.js';
import { organisations } from '../src/database/schema.js';
import { PlanLimitsService } from '../src/rate-limits/plan-limits.service.js';
import type { LimitOverrides, Plan } from '../src/rate-limits/plans.js';
import { createApp, createUser, signInAdmin, type TestUser } from './helpers.js';

describe('Rate limits (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let colleague: TestUser;
  let orgId: string;
  const model = new FakeModel();
  const http = () => request(app.getHttpServer());

  /** Sets the test workspace's plan and overrides, as a subscription would. */
  async function setPlan(rateLimits: LimitOverrides, plan: Plan = 'standard') {
    await app.get<Db>(getDrizzleToken()).update(organisations).set({ plan, rateLimits }).where(eq(organisations.id, orgId));
    app.get(PlanLimitsService).forget(orgId);
  }

  beforeAll(async () => {
    process.env.RATE_LIMITS = 'on';
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    app = await createApp(new InMemoryDisk(), (b) => b.overrideProvider(ModelFactory).useValue({ create: () => model }));
    admin = await signInAdmin(app);
    requester = await createUser(app, admin);
    colleague = await createUser(app, admin);
    orgId = (await http().get('/api/organisation').set('Cookie', admin).expect(200)).body.id;
  });

  afterAll(async () => {
    if (orgId) await setPlan({});
    process.env.RATE_LIMITS = 'off';
    process.env.SIGNIN_IP_LIMIT = '1000';
    await app?.close();
  });

  it('show admins the plan and limits, which only whoever runs FlowDesk can change', async () => {
    const standard = await http().get('/api/organisation/limits').set('Cookie', admin).expect(200);
    expect(standard.body.plan).toBe('standard');
    expect(standard.body.limits).toContainEqual(expect.objectContaining({ key: 'apiPerMinute', value: 300, planValue: 300 }));
    await http().get('/api/organisation/limits').set('Cookie', requester.cookie).expect(403);
    await http().patch('/api/organisation').set('Cookie', admin).send({ plan: 'enterprise' }).expect(400);
    await http().patch('/api/organisation').set('Cookie', admin).send({ rateLimits: { apiPerMinute: 100000 } }).expect(400);

    await setPlan({ aiMessagesPerDay: 12345 }, 'business');
    const business = await http().get('/api/organisation/limits').set('Cookie', admin).expect(200);
    expect(business.body.plan).toBe('business');
    expect(business.body.limits).toContainEqual(expect.objectContaining({ key: 'apiPerMinute', value: 600 }));
    expect(business.body.limits).toContainEqual(expect.objectContaining({ key: 'aiMessagesPerDay', value: 12345, planValue: 5000 }));
    await setPlan({});
  });

  // Each limit gets people who haven't made requests yet: going over blocks a person for the rest of the window.
  it('count each person’s requests on their own, by the plan', async () => {
    const person = await createUser(app, admin);
    await setPlan({ apiPerMinute: 3 });
    for (let i = 0; i < 3; i++) await http().get('/api/tickets').set('Cookie', person.cookie).expect(200);
    const over = await http().get('/api/tickets').set('Cookie', person.cookie).expect(429);
    expect(over.body.message).toBe('Too many requests. Wait a moment and try again.');
    expect(Number(over.headers['retry-after-api'])).toBeGreaterThan(0);
    // A colleague has their own count.
    await http().get('/api/tickets').set('Cookie', colleague.cookie).expect(200);
    await setPlan({});
  });

  it('cap AI messages per person, and for the whole workspace', async () => {
    const agent = await http()
      .post('/api/agents')
      .set('Cookie', admin)
      .send({ name: 'Limited', provider: 'anthropic', model: 'claude-sonnet-5-5', apiKey: 'sk-ant-test-1234567890abcd', tools: [], chat: 'everyone' })
      .expect(201);
    const chat = (cookie: string) => http().post(`/api/agents/${agent.body.id}/chat`).set('Cookie', cookie).send({ messages: [{ role: 'user', content: 'Hi' }] });
    await setPlan({ aiMessagesPerHour: 2, aiMessagesPerDay: 3 });

    model.reply('One');
    model.reply('Two');
    model.reply('Three');
    await chat(requester.cookie).expect(200);
    await chat(requester.cookie).expect(200);
    await chat(requester.cookie).expect(429); // their own hourly allowance
    await chat(colleague.cookie).expect(200);
    await chat(colleague.cookie).expect(429); // the workspace's daily allowance
    await setPlan({});
    await http().delete(`/api/agents/${agent.body.id}`).set('Cookie', admin).expect(204);
  });

  it('cap new records per person', async () => {
    const person = await createUser(app, admin);
    await setPlan({ recordsPerHour: 2 });
    const raise = () => http().post('/api/tickets').set('Cookie', person.cookie).send({ type: 'incident', title: 'Printer jam on floor 2', description: 'Again' });
    await raise().expect(201);
    await raise().expect(201);
    await raise().expect(429);
    await setPlan({});
  });

  // Last: it blocks sign-in from this address for a minute.
  it('slow down guessing passwords across many accounts from one address', async () => {
    // Every guess is for a different account, so only the per-address limit can stop them.
    process.env.SIGNIN_IP_LIMIT = '3';
    const guess = (n: number) => http().post('/api/auth/sign-in').send({ email: `nobody-${n}-${orgId}@example.com`, password: 'wrong-password-1' });
    const answers = [];
    for (let n = 1; n <= 4; n++) answers.push(await guess(n));
    const stopped = answers.find((res) => res.status === 429);
    expect(stopped?.headers['retry-after-signin-ip']).toBeDefined();
    expect(stopped?.headers['retry-after-signin']).toBeUndefined();
  });
});
