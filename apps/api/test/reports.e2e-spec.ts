import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { SlaService } from '../src/sla/sla.service.js';
import { createApp, createUser, joinGroup, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;
interface Summary {
  bucket: string;
  trend: { start: string; created: number; resolved: number }[];
  sla: Record<'response' | 'resolution', { met: number; breached: number; running: number; compliance: number | null }>;
  resolution: { resolved: number; medianHours: number | null };
  atRisk: number;
  breachedOpen: number;
}

const MINUTE = 60_000;

describe('Reports (e2e)', () => {
  let app: INestApplication<App>;
  let sla: SlaService;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  const http = () => request(app.getHttpServer());
  // Only this file's tickets are opened after this moment, and their titles share this word.
  const since = new Date(Date.now() - 1000).toISOString();
  const word = `rpt${Date.now().toString(36)}`;

  beforeAll(async () => {
    app = await createApp();
    sla = app.get(SlaService);
    admin = await signInAdmin(app);
    [requester, agent] = await Promise.all([createUser(app, admin), createUser(app, admin, ['agent'])]);
    await joinGroup(app, admin, 'Network Team', agent.id);
  });

  afterAll(() => app?.close());

  const summary = async (query: Record<string, string> = { from: since }) =>
    (await http().get('/api/reports/summary').query(query).set('Cookie', agent.cookie).expect(200)).body as Summary;
  const flagged = async (flag: string) =>
    ((await http().get('/api/tickets').query({ sla: flag, q: word }).set('Cookie', agent.cookie).expect(200)).body as { items: { number: string }[] }).items
      .map((t) => t.number)
      .sort();
  const move = (number: string, to: string, note?: string) =>
    http().post(`/api/tickets/${number}/transitions`).set('Cookie', agent.cookie).send({ to, note }).expect(200);

  it('is for the desk only, and checks its dates', async () => {
    await http().get('/api/reports/summary').set('Cookie', requester.cookie).expect(403);
    await http().get('/api/reports/summary').query({ from: '2026-12-10', to: '2026-12-01' }).set('Cookie', agent.cookie).expect(400);
  });

  it('counts SLA outcomes, flags tickets at risk and breached, and charts what was opened and resolved', async () => {
    const network = ((await http().get('/api/categories').set('Cookie', requester.cookie).expect(200)).body as { id: string; name: string }[]).find(
      (c) => c.name === 'Network',
    )!.id;
    const raise = async (n: number) =>
      (
        await http()
          .post('/api/tickets')
          .set('Cookie', requester.cookie)
          .send({ type: 'incident', title: `${word} outage ${n}`, priority: 'P1', categoryId: network })
          .expect(201)
      ).body as { number: string; createdAt: string };
    const [answered, late1, late2] = [await raise(1), await raise(2), await raise(3)];
    const created = new Date(late2.createdAt).getTime();

    // Answered in time: first response met. Then resolved.
    await move(answered.number, 'in_progress');
    await move(answered.number, 'resolved', 'Restarted the switch.');

    // A P1 must be answered in 15 minutes: at 13 the other two are at risk, at 16 breached.
    await sla.sweep(new Date(created + 13 * MINUTE));
    expect(await flagged('at_risk')).toEqual([late1.number, late2.number].sort());
    expect(await flagged('breached')).toEqual([]);
    await sla.sweep(new Date(created + 16 * MINUTE));
    expect(await flagged('at_risk')).toEqual([]);
    expect(await flagged('breached')).toEqual([late1.number, late2.number].sort());

    const report = await summary();
    expect(report.sla.response).toEqual({ met: 1, breached: 2, running: 0, compliance: 33 });
    expect(report.sla.resolution).toMatchObject({ met: 0, breached: 0, compliance: null });
    expect(report.resolution.resolved).toBe(1);
    expect(report.resolution.medianHours).toBeLessThan(1);
    expect(report.bucket).toBe('day');
    expect(report.trend.reduce((n, b) => n + b.created, 0)).toBe(3);
    expect(report.trend.reduce((n, b) => n + b.resolved, 0)).toBe(1);
    expect(report.breachedOpen).toBeGreaterThanOrEqual(2);

    // Resolving takes a ticket off the breached list: the desk no longer owes it anything.
    await move(late1.number, 'in_progress');
    await move(late1.number, 'resolved', 'Replaced the cable.');
    expect(await flagged('breached')).toEqual([late2.number]);
  });

  it('charts longer periods by week, and periods before any ticket as empty, in the report time zone', async () => {
    expect((await summary({ from: new Date(Date.now() - 120 * 86_400_000).toISOString() })).bucket).toBe('week');
    const empty = await summary({ from: '2020-01-01T00:00:00+05:30', to: '2020-01-08T00:00:00+05:30' });
    expect(empty.trend).toHaveLength(7);
    expect(empty.trend.every((b) => b.created === 0 && b.resolved === 0)).toBe(true);
    expect(empty.sla.response.compliance).toBeNull();
    expect(empty.resolution).toEqual({ resolved: 0, medianHours: null, p90Hours: null });
  });
});
