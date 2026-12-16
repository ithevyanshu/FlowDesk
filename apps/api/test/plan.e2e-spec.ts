import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin } from './helpers.js';

const HOUR = 60;
const BUSINESS_DAY = 9 * HOUR; // Mon–Fri 09:00–18:00 IST

/**
 * The SLA targets agreed in POA.md ("Priority" table), checked against the running
 * configuration rather than the code: a pilot database seeded or edited by hand
 * would fail here before anyone's ticket is timed wrongly.
 */
const PLAN = [
  { priority: 'P1', response: 15, resolution: 4 * HOUR },
  { priority: 'P2', response: 30, resolution: 8 * HOUR },
  { priority: 'P3', response: 4 * HOUR, resolution: 3 * BUSINESS_DAY },
  { priority: 'P4', response: BUSINESS_DAY, resolution: 5 * BUSINESS_DAY },
] as const;

describe('Configuration matches the plan (e2e)', () => {
  let app: INestApplication<App>;
  let requester: { cookie: string };
  let category: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    requester = await createUser(app, await signInAdmin(app));
    const { body } = await http().get('/api/categories').set('Cookie', requester.cookie).expect(200);
    category = body.find((c: { name: string }) => c.name === 'Software').id;
  });

  afterAll(() => app?.close());

  it.each(PLAN)('times $priority tickets as the plan says', async ({ priority, response, resolution }) => {
    const { body } = await http()
      .post('/api/tickets')
      .set('Cookie', requester.cookie)
      .send({ type: 'incident', title: `Plan check ${priority}`, priority, categoryId: category })
      .expect(201);
    const target = (kind: string) => body.slas.find((s: { kind: string }) => s.kind === kind)?.targetMinutes;
    expect({ response: target('response'), resolution: target('resolution') }).toEqual({ response, resolution });
  });
});
