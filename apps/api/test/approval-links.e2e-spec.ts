import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Db } from '../src/database/db.js';
import { readApprovalLink, signApprovalLink } from '../src/tickets/approval-links.js';
import { createApp, createUser, deliverEmails, mailbox, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;

describe('Approving by email (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let first: TestUser;
  let second: TestUser;
  const http = () => request(app.getHttpServer());
  const use = (token: string, body: object = {}) => http().post(`/api/approval-links/${token}`).send(body);
  const look = async (token: string) => (await http().get(`/api/approval-links/${token}`).expect(200)).body;
  const ticket = async (number: string) => (await http().get(`/api/tickets/${number}`).set('Cookie', admin).expect(200)).body;

  beforeAll(async () => {
    process.env.SECRETS_KEY = randomBytes(32).toString('base64');
    app = await createApp();
    await app.get<Db>(getDrizzleToken()).execute(sql`delete from nest_outbox.messages`);
    admin = await signInAdmin(app);
    [requester, first, second] = await Promise.all([createUser(app, admin), createUser(app, admin, ['requester', 'approver']), createUser(app, admin, ['requester', 'approver'])]);
  });
  afterAll(() => app?.close());

  /** The tokens behind the buttons of the newest approval email to someone. */
  const buttons = async (who: TestUser) => {
    await deliverEmails(app);
    const mail = mailbox(app).filter({ to: who.email }).at(-1)!;
    expect(mail.subject).toContain('Approval needed');
    const tokens = [...mail.html!.matchAll(/\/approval\/([\w-]+)/g)].map((m) => m[1]);
    expect(tokens).toHaveLength(2);
    const by = (decision: string) => tokens.find((t) => readApprovalLink(t)?.decision === decision)!;
    return { approve: by('approve'), reject: by('reject') };
  };
  const order = async (approvers: TestUser[]): Promise<string> => {
    const { body: item } = await http()
      .post('/api/catalog-items')
      .set('Cookie', admin)
      .send({
        name: `Monitor ${randomUUID().slice(0, 8)}`,
        requiresApproval: true,
        approverIds: approvers.map((a) => a.id),
        formFields: [{ key: 'why', label: 'Why do you need it?', type: 'text', required: true }],
      })
      .expect(201);
    const { body } = await http()
      .post('/api/tickets')
      .set('Cookie', requester.cookie)
      .send({ type: 'service_request', title: 'A second monitor', description: 'For the finance desk', catalogItemId: item.id, formData: { why: 'Spreadsheets' } })
      .expect(201);
    return body.number;
  };

  it('shows the request without deciding, approves on POST, and works once', async () => {
    const number = await order([first, second]);
    const { approve, reject } = await buttons(first);
    for (const token of [approve, reject, approve]) expect(await look(token)).toMatchObject({ state: 'open' });
    expect(await look(approve)).toMatchObject({
      decision: 'approve',
      approver: first.name,
      request: { number, title: 'A second monitor', requester: requester.name, step: 1, steps: 2, more: true },
    });
    // Whoever holds the email learns no more than it says: the rest takes signing in.
    expect(JSON.stringify(await look(approve))).not.toMatch(/Spreadsheets|finance desk|Why do you need/);
    // Opened by a person or a scanner, nothing is decided.
    expect((await ticket(number)).status).toBe('pending_approval');

    const twice = await Promise.all([use(approve), use(approve)]);
    expect(twice.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
    expect((await use(approve).expect(409)).body).toMatchObject({ state: 'decided', number });
    await use(reject, { comment: 'Changed my mind' }).expect(409);
    const closed = await look(approve);
    expect(closed).toMatchObject({ state: 'decided', number });
    expect(closed.request).toBeUndefined();

    // The chain carries on as in the app, and the history is the approver's.
    expect((await ticket(number)).status).toBe('pending_approval');
    const next = await buttons(second);
    await use(next.approve).expect(200);
    expect((await ticket(number)).status).not.toBe('pending_approval');
    const { body: activity } = await http().get(`/api/tickets/${number}/activity`).set('Cookie', admin).expect(200);
    expect(activity.filter((a: { action: string }) => a.action === 'approved').map((a: { actor: { name: string } }) => a.actor.name)).toEqual([first.name, second.name]);
  });

  it('rejects with a reason, which it insists on', async () => {
    const number = await order([first]);
    const { reject } = await buttons(first);
    await use(reject).expect(400);
    expect((await look(reject)).state).toBe('open');
    await use(reject, { comment: 'Too expensive' }).expect(200);
    expect((await ticket(number)).status).toBe('rejected');
  });

  it('works only for the person it was sent to', async () => {
    const number = await order([first]);
    const { approve } = await buttons(first);
    const link = readApprovalLink(approve)!;
    // Someone else's name on a real approval.
    await use(signApprovalLink({ ...link, approverId: second.id })!).expect(404);
    expect((await ticket(number)).status).toBe('pending_approval');
  });

  it('refuses expired, tampered and already decided links', async () => {
    const number = await order([first]);
    const { approve, reject } = await buttons(first);
    const link = readApprovalLink(approve)!;
    expect(Math.round((link.expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(7);

    const expired = signApprovalLink({ ...link, expiresAt: new Date(Date.now() - 1000) })!;
    expect(await look(expired)).toMatchObject({ state: 'expired', number });
    expect((await use(expired).expect(410)).body.state).toBe('expired');

    const tampered = Buffer.from(reject, 'base64url');
    tampered[32] = 1; // reject made into approve
    expect(await look(tampered.toString('base64url'))).toEqual({ state: 'invalid', message: expect.any(String) });
    await use(tampered.toString('base64url')).expect(404);
    expect((await ticket(number)).status).toBe('pending_approval');

    // Decided in the app meanwhile.
    await http().post(`/api/tickets/${number}/approvals`).set('Cookie', first.cookie).send({ decision: 'approve' }).expect(200);
    expect(await look(reject)).toMatchObject({ state: 'decided' });
    await use(reject, { comment: 'No' }).expect(409);
  });

  it('stops working when the approver’s account is switched off', async () => {
    const gone = await createUser(app, admin, ['requester', 'approver']);
    await order([gone]);
    const { approve } = await buttons(gone);
    await http().patch(`/api/users/${gone.id}`).set('Cookie', admin).send({ active: false }).expect(200);
    expect((await look(approve)).state).toBe('invalid');
    await use(approve).expect(404);
  });
});
