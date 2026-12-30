import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin, type TestUser } from './helpers.js';

type Ref = { id: string; tag: string; name: string };

describe('Assets (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  let classes: Record<string, string>;
  const run = Date.now();
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'put' | 'patch' | 'delete', path: string, body: object = {}, cookie = agent.cookie) =>
    http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const post = (path: string, body: object, cookie = agent.cookie) => send('post', path, body, cookie);
  const get = (path: string, cookie = agent.cookie) => http().get(`/api${path}`).set('Cookie', cookie);
  const add = async (name: string, type = 'Server', body: object = {}): Promise<Ref> => (await post('/assets', { name, classId: classes[type], ...body }).expect(201)).body;

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [requester, agent] = await Promise.all([createUser(app, admin), createUser(app, admin, ['manager'])]);
    const { body } = await get('/asset-classes', admin).expect(200);
    classes = Object.fromEntries(body.map((c: { name: string; id: string }) => [c.name, c.id]));
  });
  afterAll(() => app?.close());

  it('starts with the usual classes and numbers assets without a tag', async () => {
    expect(Object.keys(classes)).toEqual(expect.arrayContaining(['Laptop', 'Server', 'Application', 'Network device', 'Service', 'Other']));
    const { body: laptop } = await post('/assets', { name: 'Ravi’s laptop', classId: classes.Laptop, ownerId: requester.id, attributes: { model: 'T14', colour: 'red' } }).expect(201);
    expect(laptop).toMatchObject({ tag: expect.stringMatching(/^AST\d{7}$/), status: 'in_use', attributes: { model: 'T14' }, owner: { id: requester.id } });
    const { body: changed } = await send('patch', `/assets/${laptop.tag}`, { status: 'in_stock', ownerId: null, attributes: { warranty_ends: '2030-01-31' } }).expect(200);
    expect(changed).toMatchObject({ status: 'in_stock', owner: null, attributes: { model: 'T14', warranty_ends: '2030-01-31' } });
    await send('patch', `/assets/${laptop.tag}`, { attributes: { warranty_ends: 'soon' } }).expect(400);
    const { body: log } = await get(`/assets/${laptop.tag}/activity`).expect(200);
    expect(log.at(-1).changes).toMatchObject({ status: { from: 'in_use', to: 'in_stock' }, 'Warranty ends': { to: '2030-01-31' } });
  });

  it('keeps tags unique whatever their capitals', async () => {
    const tag = `SRV-${run}`;
    await add('Web 1', 'Server', { tag });
    await post('/assets', { name: 'Web 2', classId: classes.Server, tag: tag.toLowerCase() }).expect(409);
    await post('/assets', { name: 'Web 2', classId: classes.Server, tag: 'a/b' }).expect(400);
    expect((await get(`/assets/${tag.toLowerCase()}`).expect(200)).body.name).toBe('Web 1');
  });

  it('relates assets both ways and says what goes down with one', async () => {
    const [rack, web, mail, printer] = [await add('Rack switch', 'Network device'), await add('Web server'), await add('Mail', 'Service'), await add('Printer', 'Other')];
    await post(`/assets/${web.tag}/relations`, { type: 'depends_on', asset: rack.tag }).expect(200);
    await post(`/assets/${web.tag}/relations`, { type: 'runs_on', asset: mail.tag, reverse: true }).expect(200);
    await post(`/assets/${printer.tag}/relations`, { type: 'connects_to', asset: rack.tag }).expect(200);
    await post(`/assets/${rack.tag}/relations`, { type: 'depends_on', asset: rack.tag }).expect(400);
    // A loop doesn't trip it.
    await post(`/assets/${rack.tag}/relations`, { type: 'depends_on', asset: mail.tag }).expect(200);

    const { body } = await get(`/assets/${rack.tag}`).expect(200);
    expect(body.relations.map((r: { type: string; reverse: boolean; asset: Ref }) => [r.type, r.reverse, r.asset.name])).toEqual([
      ['depends_on', false, 'Mail'],
      ['connects_to', true, 'Printer'],
      ['depends_on', true, 'Web server'],
    ]);
    expect(body.affects.map((a: Ref & { through: Ref }) => [a.name, a.through.name])).toEqual([
      ['Web server', 'Rack switch'],
      ['Mail', 'Web server'],
    ]);
    const { body: graph } = await get(`/assets/${mail.tag}/graph`).expect(200);
    expect(graph.nodes).toHaveLength(4);
    expect(graph.relations).toHaveLength(4);
    await post(`/assets/${rack.tag}/relations/remove`, { type: 'depends_on', asset: web.tag, reverse: true }).expect(200);
    expect((await get(`/assets/${rack.tag}`)).body.affects).toEqual([]);
  });

  it('links to incidents, changes and problems, with their impact', async () => {
    const [db, shop] = [await add('Database'), await add('Web shop', 'Application')];
    await post(`/assets/${shop.tag}/relations`, { type: 'depends_on', asset: db.tag }).expect(200);
    const { body: inc } = await post('/tickets', { type: 'incident', title: 'Database is slow' }, requester.cookie).expect(201);
    const { body: chg } = await post('/changes', { title: 'Grow the database' }).expect(201);
    const { body: prb } = await post('/problems', { title: 'Database runs out of space' }).expect(201);
    const { body: linked } = await post(`/assets/${db.tag}/links`, { record: inc.number }).expect(200);
    expect(linked).toMatchObject({ items: [{ tag: db.tag }], affects: [{ tag: shop.tag, through: { tag: db.tag } }], canLink: true });
    for (const r of [chg, prb]) await post(`/assets/${db.tag}/links`, { record: r.number }).expect(200);
    const { body: page } = await get(`/assets/${db.tag}`).expect(200);
    expect([page.tickets[0].number, page.changes[0].number, page.problems[0].number]).toEqual([inc.number, chg.number, prb.number]);

    // Requesters aren't told about assets.
    await get(`/assets/linked/${inc.number}`, requester.cookie).expect(403);
    await get(`/assets/${db.tag}`, requester.cookie).expect(403);
    const { body: theirs } = await get(`/tickets/${inc.number}/activity`, requester.cookie).expect(200);
    expect(theirs.some((a: { action: string }) => a.action.startsWith('asset_'))).toBe(false);
    expect((await send('delete', `/assets/${db.tag}/links/${inc.number}`).expect(200)).body.items).toEqual([]);
  });

  it('lets admins add classes with their own fields', async () => {
    const body = { name: `Phone ${run}`, fields: [{ key: 'imei', label: 'IMEI', type: 'text', required: true }] };
    await post('/asset-classes', body).expect(403);
    const { body: phone } = await post('/asset-classes', body, admin).expect(201);
    await post('/asset-classes', body, admin).expect(409);
    await post('/assets', { name: 'Desk phone', classId: phone.id }).expect(400);
    const { body: made } = await post('/assets', { name: 'Desk phone', classId: phone.id, attributes: { imei: '123' } }).expect(201);
    // Another class keeps only its own fields.
    expect((await send('patch', `/assets/${made.tag}`, { classId: classes.Other }).expect(200)).body.attributes).toEqual({});
    await send('put', `/asset-classes/${phone.id}`, { ...body, active: false }, admin).expect(200);
    await post('/assets', { name: 'Another', classId: phone.id, attributes: { imei: '1' } }).expect(400);
  });

  it.each(['csv', 'xml'])('exports and imports by asset tag (%s)', async (format) => {
    const tag = `${format}-${run}`;
    const server = await add(`Export ${format}`, 'Server', { tag, attributes: { ip_address: '10.0.0.1' } });
    const { text } = await get(`/export/assets?format=${format}&q=${tag}`).buffer(true).parse((res, done) => {
      let data = '';
      res.on('data', (c: Buffer) => (data += c.toString()));
      res.on('end', () => done(null, data));
    }).expect(200).then((r) => ({ text: r.body as string }));
    expect(text).toContain('10.0.0.1');
    const { body: same } = await post('/import/assets', { format, content: text, match: 'key' }).expect(200);
    expect(same.counts).toMatchObject({ unchanged: 1, failed: 0 });
    const content = text.replace('10.0.0.1', '10.0.0.2');
    await post('/import/assets', { format, content, match: 'key', dryRun: false }).expect(200);
    expect((await get(`/assets/${server.tag}`)).body.attributes.ip_address).toBe('10.0.0.2');
  });

  it('adds assets from a file, saying which rows can’t be read', async () => {
    const content = `Asset tag,Name,Class,Status,Owner,IP address\nNEW-${run},New server,server,In stock,${requester.email},10.1.1.1\n,No class,,,,\n,Odd,spaceship,,,\n`;
    const { body: plan } = await post('/import/assets', { format: 'csv', content }).expect(200);
    expect(plan.counts).toMatchObject({ created: 1, failed: 2 });
    await post('/import/assets', { format: 'csv', content, dryRun: false, skipErrors: true }).expect(200);
    const { body: found } = await get(`/search?q=NEW-${run}&limit=5`).expect(200);
    expect(found.exact).toMatchObject({ url: `/assets/NEW-${run}` });
    const { body: list } = await get(`/assets?q=NEW-${run}&status=in_stock`).expect(200);
    expect(list.items[0]).toMatchObject({ className: 'Server', ownerName: requester.name });
  });
});
