import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, joinGroup, signInAdmin, type TestUser } from './helpers.js';

describe('Sorting, parent and child tickets, Sys IDs and global search (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let other: TestUser;
  let agent: TestUser;
  let deskId: string;
  const http = () => request(app.getHttpServer());
  /** Words only this run's tickets carry, so searches find them and nothing older. */
  const tag = `zq${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [requester, other, agent] = await Promise.all([createUser(app, admin), createUser(app, admin), createUser(app, admin, ['agent'])]);
    deskId = await joinGroup(app, admin, 'Service Desk', agent.id);
  });

  afterAll(() => app?.close());

  /** An incident raised by `who`, being worked by the agent. */
  async function worked(title: string, who: TestUser = requester, priority = 'P3') {
    const { body } = await http().post('/api/tickets').set('Cookie', who.cookie).send({ type: 'incident', title, priority }).expect(201);
    await http().patch(`/api/tickets/${body.number}`).set('Cookie', agent.cookie).send({ assignedGroupId: deskId }).expect(200);
    await http().post(`/api/tickets/${body.number}/transitions`).set('Cookie', agent.cookie).send({ to: 'in_progress' }).expect(200);
    return body as { id: string; number: string };
  }

  describe('sorting', () => {
    it('sorts ticket and subtask pages on the server, either way', async () => {
      await worked(`${tag} Bravo printer`, requester, 'P1');
      await worked(`${tag} Alpha laptop`, requester, 'P4');
      await worked(`${tag} Charlie screen`, requester, 'P2');
      const titles = async (query: string) =>
        (await http().get(`/api/tickets?q=${tag}&${query}`).set('Cookie', agent.cookie).expect(200)).body.items.map((t: { title: string }) => t.title.split(' ')[1]);
      expect(await titles('sort=title')).toEqual(['Alpha', 'Bravo', 'Charlie']);
      expect(await titles('sort=title&dir=desc')).toEqual(['Charlie', 'Bravo', 'Alpha']);
      expect(await titles('sort=priority')).toEqual(['Bravo', 'Charlie', 'Alpha']);
      // An unknown column keeps the default order (newest first) rather than failing.
      expect(await titles('sort=nosuch')).toEqual(['Charlie', 'Alpha', 'Bravo']);
      await http().get('/api/tickets?sort=drop%20table').set('Cookie', agent.cookie).expect(400);

      const parent = await worked(`${tag} Subtask parent`);
      for (const title of ['Zulu cable', 'Mike switch', 'Echo port'])
        await http().post(`/api/tickets/${parent.number}/subtasks`).set('Cookie', agent.cookie).send({ title, assignedGroupId: deskId }).expect(201);
      const { body } = await http().get(`/api/subtasks?parent=${parent.number}&sort=title&dir=desc`).set('Cookie', agent.cookie).expect(200);
      expect(body.items.map((s: { title: string }) => s.title)).toEqual(['Zulu cable', 'Mike switch', 'Echo port']);
    });
  });

  describe('parent and child tickets', () => {
    it('links a child to one parent, shows each side, and notes it on both', async () => {
      const parent = await worked(`${tag} Email down for everyone`);
      const child = await worked(`${tag} Can't send mail`);
      const { body: linked } = await http().put(`/api/tickets/${child.number}/parent`).set('Cookie', agent.cookie).send({ ticket: parent.number }).expect(200);
      expect(linked.parent).toMatchObject({ number: parent.number });

      const second = await worked(`${tag} Calendar not syncing`);
      const { body: withChildren } = await http().post(`/api/tickets/${parent.number}/children`).set('Cookie', agent.cookie).send({ ticket: second.number }).expect(200);
      expect(withChildren.children.map((c: { number: string }) => c.number).sort()).toEqual([child.number, second.number].sort());
      expect(withChildren.openChildren.sort()).toEqual([child.number, second.number].sort());

      const { body: activity } = await http().get(`/api/tickets/${parent.number}/activity`).set('Cookie', agent.cookie).expect(200);
      expect(activity.map((a: { action: string }) => a.action)).toContain('child_added');
      const { body: childActivity } = await http().get(`/api/tickets/${child.number}/activity`).set('Cookie', agent.cookie).expect(200);
      expect(childActivity.find((a: { action: string }) => a.action === 'parent_set')?.changes).toEqual({ parent: { from: null, to: parent.number } });

      // Removing from either side.
      const { body: unlinked } = await http().delete(`/api/tickets/${parent.number}/children/${second.number}`).set('Cookie', agent.cookie).expect(200);
      expect(unlinked.children.map((c: { number: string }) => c.number)).toEqual([child.number]);
      const { body: freed } = await http().delete(`/api/tickets/${child.number}/parent`).set('Cookie', agent.cookie).expect(200);
      expect(freed.parent).toBeNull();
    });

    it('refuses loops and self-links', async () => {
      const top = await worked(`${tag} Top`);
      const middle = await worked(`${tag} Middle`);
      const bottom = await worked(`${tag} Bottom`);
      await http().put(`/api/tickets/${top.number}/parent`).set('Cookie', agent.cookie).send({ ticket: top.number }).expect(400);
      await http().put(`/api/tickets/${middle.number}/parent`).set('Cookie', agent.cookie).send({ ticket: top.number }).expect(200);
      await http().put(`/api/tickets/${bottom.number}/parent`).set('Cookie', agent.cookie).send({ ticket: middle.number }).expect(200);
      const loop = await http().put(`/api/tickets/${top.number}/parent`).set('Cookie', agent.cookie).send({ ticket: bottom.number }).expect(400);
      expect(loop.body.message).toContain('ancestor');
    });

    it('blocks resolving a parent while a child is open', async () => {
      const parent = await worked(`${tag} Network outage`);
      const child = await worked(`${tag} Wi-Fi down on floor 2`);
      await http().put(`/api/tickets/${child.number}/parent`).set('Cookie', agent.cookie).send({ ticket: parent.number }).expect(200);
      const blocked = await http().post(`/api/tickets/${parent.number}/transitions`).set('Cookie', agent.cookie).send({ to: 'resolved', note: 'Fixed' }).expect(409);
      expect(blocked.body.message).toContain(child.number);
      await http().post(`/api/tickets/${child.number}/transitions`).set('Cookie', agent.cookie).send({ to: 'resolved', note: 'Fixed' }).expect(200);
      await http().post(`/api/tickets/${parent.number}/transitions`).set('Cookie', agent.cookie).send({ to: 'resolved', note: 'Fixed' }).expect(200);
    });

    it('lets requesters see only the linked tickets they may read, and not link them', async () => {
      const parent = await worked(`${tag} Shared drive slow`, other);
      const child = await worked(`${tag} My files load slowly`);
      await http().put(`/api/tickets/${child.number}/parent`).set('Cookie', agent.cookie).send({ ticket: parent.number }).expect(200);
      const { body } = await http().get(`/api/tickets/${child.number}`).set('Cookie', requester.cookie).expect(200);
      expect(body.parent).toBeNull();
      expect(body.canLink).toBe(false);
      await http().delete(`/api/tickets/${child.number}/parent`).set('Cookie', requester.cookie).expect(404);
    });
  });

  describe('Sys IDs and global search', () => {
    it('opens a record by its Sys ID, only for people who may see it', async () => {
      const ticket = await worked(`${tag} Keyboard broken`);
      const { body: hit } = await http().get(`/api/search/sys-id/${ticket.id}`).set('Cookie', requester.cookie).expect(200);
      expect(hit).toMatchObject({ table: 'tickets', number: ticket.number, url: `/tickets/${ticket.number}` });
      await http().get(`/api/search/sys-id/${ticket.id}`).set('Cookie', other.cookie).expect(404);

      const { body: groups } = await http().get('/api/groups').set('Cookie', admin).expect(200);
      const { body: group } = await http().get(`/api/search/sys-id/${groups[0].id}`).set('Cookie', admin).expect(200);
      expect(group).toMatchObject({ table: 'groups', url: `/groups/${groups[0].id}` });
      await http().get(`/api/search/sys-id/${randomUUID()}`).set('Cookie', admin).expect(404);
      await http().get('/api/search/sys-id/not-an-id').set('Cookie', admin).expect(404);
    });

    it('finds tickets, subtasks and people by number, Sys ID, title or name, grouped and limited by access', async () => {
      const ticket = await worked(`${tag} Monitor flickers`);
      await http().post(`/api/tickets/${ticket.number}/subtasks`).set('Cookie', agent.cookie).send({ title: `${tag} Swap the monitor`, assignedGroupId: deskId }).expect(201);

      const { body: staff } = await http().get(`/api/search?q=${tag}`).set('Cookie', admin).expect(200);
      const types = staff.groups.map((g: { type: string }) => g.type);
      expect(types).toEqual(expect.arrayContaining(['tickets', 'subtasks']));
      expect(staff.groups.find((g: { type: string }) => g.type === 'tickets').total).toBeGreaterThan(1);

      // A requester finds their own tickets and nothing of the desk's.
      const { body: mine } = await http().get(`/api/search?q=${tag}`).set('Cookie', requester.cookie).expect(200);
      expect(mine.groups.map((g: { type: string }) => g.type)).toEqual(['tickets']);
      const { body: theirs } = await http().get(`/api/search?q=${tag}`).set('Cookie', other.cookie).expect(200);
      expect(theirs.groups.find((g: { type: string }) => g.type === 'tickets')?.items.map((t: { number: string }) => t.number) ?? []).not.toContain(ticket.number);

      // A number or Sys ID names one record, to open straight away.
      const { body: byNumber } = await http().get(`/api/search?q=${ticket.number.toLowerCase()}`).set('Cookie', agent.cookie).expect(200);
      expect(byNumber.exact).toMatchObject({ number: ticket.number, url: `/tickets/${ticket.number}` });
      const { body: bySysId } = await http().get(`/api/search?q=${ticket.id}`).set('Cookie', agent.cookie).expect(200);
      expect(bySysId).toMatchObject({ exact: { number: ticket.number }, groups: [] });
      const { body: hidden } = await http().get(`/api/search?q=${ticket.number}`).set('Cookie', other.cookie).expect(200);
      expect(hidden.exact).toBeNull();

      // People by name, for those who may read users.
      const { body: people } = await http().get(`/api/search?q=${encodeURIComponent(agent.email)}`).set('Cookie', admin).expect(200);
      expect(people.groups.find((g: { type: string }) => g.type === 'people')?.items[0]).toMatchObject({ id: agent.id, url: `/users/${agent.id}` });
      await http().get('/api/search?q=').set('Cookie', admin).expect(400);
    });
  });
});
