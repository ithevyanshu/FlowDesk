import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin } from './helpers.js';

const cookieOf = (res: request.Response) =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-sid='))!
    .split(';')[0];

interface Entry {
  table: string;
  name: string;
  op: string;
  reason?: string | null;
  data: Record<string, unknown> | null;
}
interface SetFile {
  set: { instance: string; name: string };
  entries: Entry[];
  signature?: string;
}
interface Row {
  entryId: string;
  table: string;
  name: string;
  result: string;
  message: string;
  action: string;
}

// Two workspaces in one database stand in for two instances: the file's instance id is changed,
// as if it came from elsewhere (so it's unsigned, and retrieved with "trust").
describe('Config sets (e2e)', () => {
  let app: INestApplication<App>;
  let source: string; // the seeded workspace's admin
  let target: string; // a second workspace's admin
  const tag = randomUUID().slice(0, 8);
  const otherInstance = randomUUID();
  const http = () => request(app.getHttpServer());

  /** Exports a set and makes it look like it came from another instance. */
  const exported = async (setId: string) => {
    const res = await http()
      .get(`/api/config-sets/${setId}/export`)
      .set('Cookie', source)
      .expect(200);
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename=".+\.configset\.json"/,
    );
    const file = JSON.parse(res.text) as SetFile;
    file.set.instance = otherInstance;
    delete file.signature;
    return file;
  };
  const retrieve = (file: SetFile, trust = true) =>
    http()
      .post('/api/config-sets/retrieve')
      .set('Cookie', target)
      .send({ content: JSON.stringify(file), trust });
  const preview = async (setId: string) =>
    (
      await http()
        .get(`/api/config-sets/${setId}/preview`)
        .set('Cookie', target)
        .expect(200)
    ).body as { rows: Row[]; ready: boolean };
  const newSet = async (name: string) =>
    (
      await http()
        .post('/api/config-sets')
        .set('Cookie', source)
        .send({ name })
        .expect(201)
    ).body as { id: string };
  const complete = (id: string) =>
    http()
      .patch(`/api/config-sets/${id}`)
      .set('Cookie', source)
      .send({ state: 'complete' })
      .expect(200);

  let first: string; // the first set, retrieved on the target
  let category: string; // the category's id on the source

  beforeAll(async () => {
    delete process.env.TRANSFER_KEY;
    app = await createApp();
    source = await signInAdmin(app);
    const res = await http()
      .post('/api/signup')
      .send({
        organisation: { name: `Target ${tag}`, kind: 'company' },
        admin: {
          name: 'Tara Target',
          email: `target-${tag}@example.com`,
          password: 'target-password-123',
        },
      });
    expect(res.status).toBe(201);
    target = cookieOf(res);
  });

  afterAll(() => app?.close());

  it('records setup changes in the current set, each record once at its latest state', async () => {
    // Made before the set: it lands in Default, and comes along later as a dependency.
    const group = await http()
      .post('/api/groups')
      .set('Cookie', source)
      .send({ name: `Network ${tag}` })
      .expect(201);
    const set = await newSet(`VPN ${tag}`);
    const current = await http()
      .get('/api/config-sets/current')
      .set('Cookie', source)
      .expect(200);
    expect(current.body).toMatchObject({ id: set.id, isDefault: false });

    const cat = await http()
      .post('/api/categories')
      .set('Cookie', source)
      .send({ name: `VPN ${tag}`, defaultGroupId: group.body.id })
      .expect(201);
    category = cat.body.id;
    await http()
      .patch(`/api/categories/${category}`)
      .set('Cookie', source)
      .send({ description: 'Remote access' })
      .expect(200);
    await http()
      .post('/api/catalog-items')
      .set('Cookie', source)
      .send({
        name: `VPN access ${tag}`,
        categoryId: category,
        fulfilmentGroupId: group.body.id,
        formFields: [
          {
            key: 'reason',
            label: 'Why you need it',
            type: 'textarea',
            required: true,
          },
        ],
      })
      .expect(201);

    const got = await http()
      .get(`/api/config-sets/${set.id}`)
      .set('Cookie', source)
      .expect(200);
    expect(
      got.body.entries.map((e: Entry) => `${e.table}:${e.name}`).sort(),
    ).toEqual([`catalog_items:VPN access ${tag}`, `categories:VPN ${tag}`]);
    expect(
      got.body.entries.find((e: Entry) => e.table === 'categories').data,
    ).toMatchObject({
      description: 'Remote access',
      routesTo: `Network ${tag}`,
    });

    const list = await http()
      .get('/api/config-sets')
      .set('Cookie', source)
      .expect(200);
    const def = list.body.sets.find((s: { isDefault: boolean }) => s.isDefault);
    const defSet = await http()
      .get(`/api/config-sets/${def.id}`)
      .set('Cookie', source)
      .expect(200);
    expect(defSet.body.entries.map((e: Entry) => e.name)).toContain(
      `Network ${tag}`,
    );

    await complete(set.id);
    // Complete sets stop recording: changes go to Default again.
    expect(
      (
        await http()
          .get('/api/config-sets/current')
          .set('Cookie', source)
          .expect(200)
      ).body.isDefault,
    ).toBe(true);

    const file = await exported(set.id);
    const groupEntry = file.entries.find((e) => e.table === 'groups');
    expect(groupEntry).toMatchObject({
      name: `Network ${tag}`,
      reason: `Included because VPN ${tag} needs it`,
    });
    // References travel by name, never by id.
    expect(JSON.stringify(file.entries.map((e) => e.data))).not.toContain(
      group.body.id,
    );

    const r = await retrieve(file);
    expect(r.status).toBe(201);
    first = r.body.id;
  });

  it('refuses files it shouldn’t trust or can’t read', async () => {
    const set = (
      await http().get('/api/config-sets').set('Cookie', source).expect(200)
    ).body.sets.find((s: { name: string }) => s.name === `VPN ${tag}`);
    const file = await exported(set.id);
    expect((await retrieve(file, false)).body.message).toMatch(/isn’t signed/);
    await http()
      .post('/api/config-sets/retrieve')
      .set('Cookie', target)
      .send({ content: 'not json', trust: true })
      .expect(400);
    expect(
      (
        await retrieve({
          ...file,
          entries: [{ ...file.entries[0], table: 'users' }],
        })
      ).status,
    ).toBe(400);
    // A file made here is refused: its changes are already here.
    const own = await http()
      .get(`/api/config-sets/${set.id}/export`)
      .set('Cookie', source)
      .expect(200);
    expect(
      (
        await http()
          .post('/api/config-sets/retrieve')
          .set('Cookie', source)
          .send({ content: own.text, trust: true })
          .expect(400)
      ).body.message,
    ).toMatch(/made on this instance/);
    // Only admins.
    const agent = await createUser(app, source, ['agent']);
    await http()
      .get('/api/config-sets')
      .set('Cookie', agent.cookie)
      .expect(403);
  });

  it('signs files with the transfer key and refuses edited ones', async () => {
    process.env.TRANSFER_KEY = 'k'.repeat(40);
    try {
      const set = (
        await http().get('/api/config-sets').set('Cookie', source).expect(200)
      ).body.sets.find((s: { name: string }) => s.name === `VPN ${tag}`);
      const res = await http()
        .get(`/api/config-sets/${set.id}/export`)
        .set('Cookie', source)
        .expect(200);
      const file = JSON.parse(res.text) as SetFile;
      expect(file.signature).toMatch(/^[0-9a-f]{64}$/);
      // The signature is good, so it gets as far as noticing the set was made here.
      const same = await http()
        .post('/api/config-sets/retrieve')
        .set('Cookie', source)
        .send({ content: res.text })
        .expect(400);
      expect(same.body.message).toMatch(/made on this instance/);
      file.entries[0].name = 'Edited';
      const edited = await http()
        .post('/api/config-sets/retrieve')
        .set('Cookie', target)
        .send({ content: JSON.stringify(file), trust: true })
        .expect(400);
      expect(edited.body.message).toMatch(/signature doesn’t match/);
    } finally {
      delete process.env.TRANSFER_KEY;
    }
  });

  it('previews, commits in dependency order, and records the commit on the target', async () => {
    const p = await preview(first);
    expect(p.rows.map((r) => `${r.table}:${r.result}`)).toEqual([
      'groups:create',
      'categories:create',
      'catalog_items:create',
    ]);
    expect(p.ready).toBe(true);
    // A preview changes nothing.
    const before = await http()
      .get('/api/categories')
      .set('Cookie', target)
      .expect(200);
    expect(before.body.map((c: { name: string }) => c.name)).not.toContain(
      `VPN ${tag}`,
    );

    expect(
      (
        await http()
          .post(`/api/config-sets/${first}/commit`)
          .set('Cookie', target)
          .expect(200)
      ).body,
    ).toEqual({ applied: 3, skipped: 0 });
    const cats = await http()
      .get('/api/categories')
      .set('Cookie', target)
      .expect(200);
    const vpn = cats.body.find(
      (c: { name: string }) => c.name === `VPN ${tag}`,
    );
    expect(vpn).toMatchObject({ description: 'Remote access' });
    const groups = await http()
      .get('/api/groups')
      .set('Cookie', target)
      .expect(200);
    expect(vpn.defaultGroupId).toBe(
      groups.body.find((g: { name: string }) => g.name === `Network ${tag}`).id,
    );
    const items = await http()
      .get('/api/catalog-items?all=true')
      .set('Cookie', target)
      .expect(200);
    expect(
      items.body.find((i: { name: string }) => i.name === `VPN access ${tag}`),
    ).toMatchObject({
      categoryId: vpn.id,
      formFields: [expect.objectContaining({ key: 'reason' })],
    });

    // So the set can move on to the next instance, the target recorded the commit too.
    const list = await http()
      .get('/api/config-sets')
      .set('Cookie', target)
      .expect(200);
    const def = list.body.sets.find((s: { isDefault: boolean }) => s.isDefault);
    expect(def.entries).toBe(3);
    expect(
      list.body.sets.find((s: { id: string }) => s.id === first).state,
    ).toBe('committed');
    await http()
      .post(`/api/config-sets/${first}/commit`)
      .set('Cookie', target)
      .expect(409);
  });

  it('updates what was moved, flags what changed on both sides, and backs out', async () => {
    const next = await newSet(`VPN tweak ${tag}`);
    await http()
      .patch(`/api/categories/${category}`)
      .set('Cookie', source)
      .send({ description: 'Remote access for staff' })
      .expect(200);
    await complete(next.id);
    const file = await exported(next.id);
    // Group came along again as a dependency: same as the target's, so unchanged.
    const got = (await retrieve(file).expect(201)).body;
    let p = await preview(got.id);
    expect(p.rows.map((r) => `${r.table}:${r.result}`)).toEqual([
      'groups:unchanged',
      'categories:update',
    ]);

    // Someone edits the category on the target meanwhile: now it's a conflict to settle.
    const cats = await http()
      .get('/api/categories')
      .set('Cookie', target)
      .expect(200);
    const vpn = cats.body.find(
      (c: { name: string }) => c.name === `VPN ${tag}`,
    );
    await http()
      .patch(`/api/categories/${vpn.id}`)
      .set('Cookie', target)
      .send({ description: 'Edited here' })
      .expect(200);
    p = await preview(got.id);
    const row = p.rows.find((r) => r.table === 'categories')!;
    expect(row).toMatchObject({
      result: 'conflict',
      action: 'choose',
      message: 'Changed here since it was last moved',
    });
    expect(p.ready).toBe(false);
    expect(
      (
        await http()
          .post(`/api/config-sets/${got.id}/commit`)
          .set('Cookie', target)
          .expect(409)
      ).body.message,
    ).toMatch(/Settle 1 row/);

    await http()
      .put(`/api/config-sets/${got.id}/entries/${row.entryId}/choice`)
      .set('Cookie', target)
      .send({ choice: 'take' })
      .expect(204);
    expect(
      (
        await http()
          .post(`/api/config-sets/${got.id}/commit`)
          .set('Cookie', target)
          .expect(200)
      ).body,
    ).toEqual({ applied: 1, skipped: 1 });
    const after = await http()
      .get('/api/categories')
      .set('Cookie', target)
      .expect(200);
    expect(
      after.body.find((c: { id: string }) => c.id === vpn.id).description,
    ).toBe('Remote access for staff');

    // Back out: the category is as it was before the commit.
    await http()
      .post(`/api/config-sets/${got.id}/back-out`)
      .set('Cookie', target)
      .expect(204);
    const back = await http()
      .get('/api/categories')
      .set('Cookie', target)
      .expect(200);
    expect(
      back.body.find((c: { id: string }) => c.id === vpn.id).description,
    ).toBe('Edited here');

    // The first set's category was edited since its commit, so it can't be backed out.
    const refused = await http()
      .post(`/api/config-sets/${first}/back-out`)
      .set('Cookie', target)
      .expect(409);
    expect(refused.body.message).toMatch(new RegExp(`VPN ${tag}`));
  });

  it('never changes built-in access rules', async () => {
    const rules = await http()
      .get('/api/acl-rules')
      .set('Cookie', target)
      .expect(200);
    const locked = rules.body.rules.find((r: { locked: boolean }) => r.locked);
    const data = {
      table: locked.table,
      operation: locked.operation,
      field: locked.field,
      roles: [...locked.roles].sort((a: string, b: string) =>
        a.localeCompare(b),
      ),
      condition: locked.condition,
      description: 'Opened up',
      active: false,
      locked: false,
    };
    const key = `${data.table}|${data.operation}|${data.field ?? ''}|${data.condition}|${data.roles.join(',')}`;
    const file = {
      format: 'flowdesk-config-set',
      version: 1,
      schema: 0,
      set: {
        id: randomUUID(),
        name: `Sneaky ${tag}`,
        description: '',
        instance: otherInstance,
        instanceName: 'elsewhere',
        exported: new Date().toISOString(),
      },
      entries: [
        {
          table: 'acl_rules',
          id: randomUUID(),
          op: 'upsert',
          name: 'Opened up',
          key,
          data,
        },
      ],
    } as unknown as SetFile;
    const got = (await retrieve(file).expect(201)).body;
    let row = (await preview(got.id)).rows[0];
    expect(row).toMatchObject({ result: 'conflict' });
    await http()
      .put(`/api/config-sets/${got.id}/entries/${row.entryId}/choice`)
      .set('Cookie', target)
      .send({ choice: 'take' })
      .expect(204);
    row = (await preview(got.id)).rows[0];
    expect(row).toMatchObject({
      result: 'blocked',
      action: 'choose',
      message: expect.stringMatching(/built-in rule/),
    });
    await http()
      .post(`/api/config-sets/${got.id}/commit`)
      .set('Cookie', target)
      .expect(409);
    const still = await http()
      .get('/api/acl-rules')
      .set('Cookie', target)
      .expect(200);
    expect(
      still.body.rules.find((r: { id: string }) => r.id === locked.id),
    ).toMatchObject({ active: locked.active, description: locked.description });
  });
});
