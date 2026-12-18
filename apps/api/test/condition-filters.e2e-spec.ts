import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, joinGroup, signInAdmin, type TestUser } from './helpers.js';

describe('Condition filters on lists, and the moves the task board offers (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  let deskId: string;
  let fieldKey: string;
  const http = () => request(app.getHttpServer());
  /** A word only this run's tickets carry. */
  const tag = `cf${randomUUID().slice(0, 8)}`;
  const numbers: Record<string, string> = {};

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [requester, agent] = await Promise.all([createUser(app, admin), createUser(app, admin, ['agent'])]);
    deskId = await joinGroup(app, admin, 'Service Desk', agent.id);
    fieldKey = (await http().post('/api/tables/incidents/fields').set('Cookie', admin).send({ label: `Cost ${tag}`, type: 'number' }).expect(201)).body.key;
    const raise = async (name: string, priority: string, cost?: number, work = true) => {
      const { body } = await http()
        .post('/api/tickets')
        .set('Cookie', requester.cookie)
        .send({ type: 'incident', title: `${tag} ${name}`, priority, ...(cost !== undefined && { custom: { [fieldKey]: cost } }) })
        .expect(201);
      if (work) {
        await http().patch(`/api/tickets/${body.number}`).set('Cookie', agent.cookie).send({ assignedGroupId: deskId }).expect(200);
        await http().post(`/api/tickets/${body.number}/transitions`).set('Cookie', agent.cookie).send({ to: 'in_progress' }).expect(200);
      }
      numbers[name] = body.number;
    };
    await raise('printer jam', 'P1', 120);
    await raise('laptop slow', 'P2', 40);
    await raise('printer toner', 'P3', 15);
    await raise('new monitor', 'P4', undefined, false);
  });

  afterAll(async () => {
    await http().delete(`/api/tables/incidents/fields/${fieldKey}`).set('Cookie', admin);
    await app?.close();
  });

  /** The names of this run's incidents a filter keeps, in title order. */
  const names = async (filter: string, type = 'type=incident&') => {
    const { body } = await http()
      .get(`/api/tickets?${type}q=${tag}&sort=title&filter=${encodeURIComponent(filter)}`)
      .set('Cookie', agent.cookie)
      .expect(200);
    return body.items.map((t: { title: string }) => t.title.slice(tag.length + 1));
  };

  it('filter a ticket list by conditions, ORs inside ANDs', async () => {
    expect(await names('priority=P1^ORpriority=P3')).toEqual(['printer jam', 'printer toner']);
    expect(await names('priority=P1^ORpriority=P3^titleLIKEtoner')).toEqual(['printer toner']);
    expect(await names('titleSTARTSWITHzz^ORstatus=new')).toEqual(['new monitor']);
    expect(await names('assigneeISNOTEMPTY^groupLIKEservice desk')).toEqual(['laptop slow', 'printer jam', 'printer toner']);
    expect(await names('priorityNOTINP1,P2^titleNOTLIKEmonitor')).toEqual(['printer toner']);
    expect(await names(`openedLASTDAYS1^openedAFTER2020-01-01`)).toHaveLength(4);
    expect(await names('openedBEFORE2020-01-01')).toEqual([]);
  });

  it('filter on a column admins added, and only on the list of its own table', async () => {
    expect(await names(`${fieldKey}>=40`)).toEqual(['laptop slow', 'printer jam']);
    expect(await names(`${fieldKey}ISEMPTY`)).toEqual(['new monitor']);
    // The combined list of incidents and requests has no added columns.
    await http().get(`/api/tickets?filter=${fieldKey}>=40`).set('Cookie', agent.cookie).expect(400);
  });

  it('refuse a filter it cannot read, saying why', async () => {
    const bad = async (filter: string) => (await http().get(`/api/tickets?filter=${encodeURIComponent(filter)}`).set('Cookie', agent.cookie).expect(400)).body.message;
    expect(await bad('priority=P9')).toMatch(/no value "P9"/);
    expect(await bad("title=x'; drop table tickets; --^nosuch=1")).toMatch(/can't read "nosuch=1"/);
    expect(await bad('openedON01-12-2026')).toMatch(/isn't a date/);
  });

  it('export what the filtered list shows', async () => {
    const res = await http()
      .get(`/api/export/incidents?format=json&q=${tag}&filter=${encodeURIComponent('priority=P2')}`)
      .set('Cookie', agent.cookie)
      .expect(200);
    expect(JSON.parse(res.text).rows.map((r: { number: string }) => r.number)).toEqual([numbers['laptop slow']]);
  });

  it('filter subtasks, by their own fields and their parent’s', async () => {
    for (const title of ['Swap the drum', 'Order toner'])
      await http().post(`/api/tickets/${numbers['printer jam']}/subtasks`).set('Cookie', agent.cookie).send({ title, assignedGroupId: deskId }).expect(201);
    const { body } = await http()
      .get(`/api/subtasks?filter=${encodeURIComponent(`parent=${numbers['printer jam']}^titleLIKEtoner`)}`)
      .set('Cookie', agent.cookie)
      .expect(200);
    expect(body.items.map((s: { title: string }) => s.title)).toEqual(['Order toner']);
    expect(body.items[0].moves).toEqual(expect.arrayContaining([{ to: 'in_progress' }, { to: 'cancelled', requires: 'reason' }]));
  });

  it('list the status changes each ticket allows, for the task board', async () => {
    const { body } = await http().get(`/api/tickets?type=incident&q=${tag}&sort=title`).set('Cookie', agent.cookie).expect(200);
    const moves = Object.fromEntries(body.items.map((t: { title: string; moves: unknown }) => [t.title.slice(tag.length + 1), t.moves]));
    expect(moves['printer jam']).toEqual([
      { to: 'on_hold', requires: 'reason' },
      { to: 'resolved', requires: 'resolution' },
    ]);
    // A new ticket moves on by being assigned, not by a status change.
    expect(moves['new monitor']).toEqual([]);
    // The requester sees their own tickets with nothing to move while they're being worked.
    const { body: theirs } = await http().get(`/api/tickets?q=${tag}`).set('Cookie', requester.cookie).expect(200);
    expect(theirs.items.every((t: { moves: unknown[] }) => t.moves.length === 0)).toBe(true);
    expect(theirs.items[0]).not.toHaveProperty('requesterId');
  });
});
