import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;

describe('Service catalog and approvals (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let manager: TestUser; // step 1
  let security: TestUser; // step 2
  let outsider: TestUser;
  let agent: TestUser;
  let groupId: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [requester, manager, security, outsider, agent] = await Promise.all([
      createUser(app, admin),
      createUser(app, admin, ['requester', 'approver']),
      createUser(app, admin, ['requester', 'approver']),
      createUser(app, admin, ['requester', 'approver']),
      createUser(app, admin, ['agent']),
    ]);
    const { body: groups } = await http().get('/api/groups').set('Cookie', admin).expect(200);
    groupId = groups.find((g: { name: string }) => g.name === 'Service Desk').id;
  });

  afterAll(() => app?.close());

  /** A fresh catalog item with the given chain, so tests don't share state. */
  const item = async (approverIds: string[]) =>
    (
      await http()
        .post('/api/catalog-items')
        .set('Cookie', admin)
        .send({
          name: `VPN access ${randomUUID().slice(0, 8)}`,
          fulfilmentGroupId: groupId,
          requiresApproval: approverIds.length > 0,
          approverIds,
          formFields: [{ key: 'reason', label: 'Why do you need it?', type: 'textarea', required: true }],
        })
        .expect(201)
    ).body as { id: string };
  const order = async (catalogItemId: string) =>
    (
      await http()
        .post('/api/tickets')
        .set('Cookie', requester.cookie)
        .send({ type: 'service_request', title: 'VPN please', catalogItemId, formData: { reason: 'Remote work' } })
        .expect(201)
    ).body as { id: string; number: string; status: string };
  const decide = (who: TestUser, number: string, decision: 'approve' | 'reject', comment?: string) =>
    http().post(`/api/tickets/${number}/approvals`).set('Cookie', who.cookie).send({ decision, comment });
  const inbox = async (who: TestUser) =>
    ((await http().get('/api/approvals').set('Cookie', who.cookie).expect(200)).body as { ticket: { number: string } }[]).map(
      (a) => a.ticket.number,
    );

  it('runs the chain in order, then routes the request to fulfilment', async () => {
    const ticket = await order((await item([manager.id, security.id])).id);
    expect(ticket.status).toBe('pending_approval');

    // Only step 1's approver has it in their inbox; step 2 waits, outsiders can't even see it.
    expect(await inbox(manager)).toContain(ticket.number);
    expect(await inbox(security)).not.toContain(ticket.number);
    const early = await decide(security, ticket.number, 'approve').expect(403);
    expect(early.body.message).toMatch(/Waiting for .* to decide first/);
    await http().get(`/api/tickets/${ticket.number}`).set('Cookie', outsider.cookie).expect(404);
    await decide(outsider, ticket.number, 'approve').expect(404);
    await decide(requester, ticket.number, 'approve').expect(403);

    // Approvers see the requests in their chain, in the ticket list too.
    const list = await http().get('/api/tickets').query({ status: 'pending_approval' }).set('Cookie', security.cookie).expect(200);
    expect(list.body.items.map((t: { number: string }) => t.number)).toContain(ticket.number);

    const first = await decide(manager, ticket.number, 'approve').expect(200);
    expect(first.body).toMatchObject({ canDecide: false, steps: [{ state: 'approved' }, { state: 'pending' }] });
    expect(await inbox(security)).toContain(ticket.number);
    await decide(manager, ticket.number, 'approve').expect(403); // their step is done

    await decide(security, ticket.number, 'approve', 'Fine by security').expect(200);
    const { body: done } = await http().get(`/api/tickets/${ticket.number}`).set('Cookie', requester.cookie).expect(200);
    expect(done).toMatchObject({ status: 'assigned', group: { name: 'Service Desk' } });

    const { body: activity } = await http().get(`/api/tickets/${ticket.number}/activity`).set('Cookie', agent.cookie).expect(200);
    expect(activity.map((a: { action: string }) => a.action)).toEqual([
      'created',
      'approval_requested',
      'approved',
      'approved',
      'status_changed',
      'routed',
    ]);
  });

  it('ends the request on a rejection, which needs a reason, and skips the later steps', async () => {
    const ticket = await order((await item([manager.id, security.id])).id);
    await decide(manager, ticket.number, 'reject').expect(400);
    const { body } = await decide(manager, ticket.number, 'reject', 'Not in budget').expect(200);
    expect(body.steps).toMatchObject([
      { state: 'rejected', comment: 'Not in budget' },
      { state: 'skipped', comment: null },
    ]);
    const { body: rejected } = await http().get(`/api/tickets/${ticket.number}`).set('Cookie', requester.cookie).expect(200);
    expect(rejected).toMatchObject({ status: 'rejected', allowedTransitions: [] });
    expect(rejected.closedAt).not.toBeNull();
    await decide(security, ticket.number, 'approve').expect(409);
    expect(await inbox(security)).not.toContain(ticket.number);
  });

  it('approves automatically when no active approver is left in the chain', async () => {
    const departing = await createUser(app, admin, ['approver']);
    const catalogItem = await item([departing.id]);
    await http().patch(`/api/users/${departing.id}`).set('Cookie', admin).send({ active: false }).expect(200);

    const ticket = await order(catalogItem.id);
    expect(ticket.status).toBe('assigned');
    const { body: activity } = await http().get(`/api/tickets/${ticket.number}/activity`).set('Cookie', agent.cookie).expect(200);
    expect(activity.map((a: { action: string }) => a.action)).toEqual(['created', 'auto_approved', 'routed']);
  });

  it('lets nobody approve what they asked for, or raised for someone else', async () => {
    const raise = (who: TestUser, catalogItemId: string, extra: object = {}) =>
      http().post('/api/tickets').set('Cookie', who.cookie).send({ type: 'service_request', title: 'VPN for me', catalogItemId, formData: { reason: 'Remote work' }, ...extra }).expect(201);
    // Their own step is left out; the others' stay.
    const { body: shared } = await raise(manager, (await item([manager.id, security.id])).id);
    expect(shared.status).toBe('pending_approval');
    await decide(manager, shared.number, 'approve').expect(403);
    await decide(security, shared.number, 'approve').expect(200);

    // The only approver asks: an admin decides, rather than nobody.
    const { body: alone } = await raise(manager, (await item([manager.id])).id);
    expect(alone.status).toBe('pending_approval');
    expect(await inbox(manager)).not.toContain(alone.number);
    await decide(manager, alone.number, 'approve').expect(403);
    const { body: steps } = await http().get(`/api/tickets/${alone.number}/approvals`).set('Cookie', admin).expect(200);
    expect(steps.steps).toHaveLength(1);
    expect(steps.steps[0].approver.id).not.toBe(manager.id);
  });

  it('keeps the chain a request was raised with, whatever the catalog says later', async () => {
    const catalogItem = await item([manager.id]);
    const ticket = await order(catalogItem.id);
    await http().patch(`/api/catalog-items/${catalogItem.id}`).set('Cookie', admin).send({ approverIds: [security.id] }).expect(200);
    expect(await inbox(manager)).toContain(ticket.number);
    await decide(security, ticket.number, 'approve').expect(404); // not in this ticket's chain
  });

  it('lets only admins edit the catalog, and checks what they save', async () => {
    const name = `Monitor ${randomUUID().slice(0, 8)}`;
    await http().post('/api/catalog-items').set('Cookie', agent.cookie).send({ name }).expect(403);
    await http().get('/api/catalog-items?all=true').set('Cookie', agent.cookie).expect(403);

    // Approval needs an approver; approvers need the role; field keys are unique; lists need options.
    await http().post('/api/catalog-items').set('Cookie', admin).send({ name, requiresApproval: true }).expect(400);
    await http().post('/api/catalog-items').set('Cookie', admin).send({ name, approverIds: [agent.id] }).expect(400);
    await http()
      .post('/api/catalog-items')
      .set('Cookie', admin)
      .send({ name, formFields: [{ key: 'a', label: 'A', type: 'text' }, { key: 'a', label: 'B', type: 'text' }] })
      .expect(400);
    await http()
      .post('/api/catalog-items')
      .set('Cookie', admin)
      .send({ name, formFields: [{ key: 'size', label: 'Size', type: 'select', options: ['27"'] }] })
      .expect(400);

    const { body: created } = await http()
      .post('/api/catalog-items')
      .set('Cookie', admin)
      .send({ name, defaultPriority: 'P4', formFields: [{ key: 'size', label: 'Size', type: 'select', options: ['24"', '27"'] }] })
      .expect(201);
    await http().post('/api/catalog-items').set('Cookie', admin).send({ name }).expect(409);
    await http().patch(`/api/catalog-items/${created.id}`).set('Cookie', admin).send({ requiresApproval: true }).expect(400);
    await http()
      .patch(`/api/catalog-items/${created.id}`)
      .set('Cookie', admin)
      .send({ requiresApproval: true, approverIds: [security.id, manager.id] })
      .expect(200);

    const { body: all } = await http().get('/api/catalog-items?all=true').set('Cookie', admin).expect(200);
    expect(all.find((i: { id: string }) => i.id === created.id)).toMatchObject({
      requiresApproval: true,
      approvers: [{ id: security.id }, { id: manager.id }],
    });

    // Retired items leave the order form.
    await http().patch(`/api/catalog-items/${created.id}`).set('Cookie', admin).send({ active: false }).expect(200);
    const { body: active } = await http().get('/api/catalog-items').set('Cookie', requester.cookie).expect(200);
    expect(active.map((i: { id: string }) => i.id)).not.toContain(created.id);
  });
});
