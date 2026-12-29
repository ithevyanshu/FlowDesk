import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signIn, type TestUser } from './helpers.js';

const cookieOf = (res: request.Response) =>
  ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-sid='))!
    .split(';')[0];

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

interface Stage {
  id: string;
  name: string;
  kind: string;
  probability: number;
  count?: number;
  value?: string;
  deals?: number;
}

// Workspaces of its own, with the CRM on.
describe('Deals (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let other: string;
  let sales: TestUser;
  let colleague: TestUser;
  let manager: TestUser;
  let agent: TestUser;
  let acme: { id: string; number: string; name: string };
  let ravi: { id: string; name: string };
  let stages: Stage[];
  const run = randomUUID().slice(0, 8);
  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'put', path: string, body: object = {}, cookie = sales.cookie) => http()[method](`/api${path}`).set('Cookie', cookie).send(body);
  const post = (path: string, body: object = {}, cookie = sales.cookie) => send('post', path, body, cookie);
  const get = (path: string, cookie = sales.cookie) => http().get(`/api${path}`).set('Cookie', cookie);
  const workspace = async (who: string) => {
    const cookie = cookieOf(
      await http()
        .post('/api/signup')
        .send({
          organisation: { name: `${who} ${run}`, kind: 'company' },
          admin: { name: `${who} Admin`, email: `${who.toLowerCase()}-${run}@example.com`, password: 'deal-password-123' },
          timeZone: 'Asia/Kolkata',
        })
        .expect(201),
    );
    await send('patch', '/organisation', { crmEnabled: true }, cookie).expect(200);
    return cookie;
  };
  const deal = async (title: string, body: object = {}, cookie = sales.cookie) => (await post('/deals', { title: `${title} ${run}`, company: acme.number, ...body }, cookie).expect(201)).body;
  const stage = (name: string) => stages.find((s) => s.name === name)!.id;
  const numbers = async (query: string, cookie = sales.cookie) => (await get(`/deals?pageSize=100&${query}`, cookie).expect(200)).body.items.map((d: { number: string }) => d.number);

  beforeAll(async () => {
    app = await createApp();
    [admin, other] = [await workspace('Deals'), await workspace('Rival')];
    [sales, colleague, manager, agent] = await Promise.all([createUser(app, admin, ['sales']), createUser(app, admin, ['sales']), createUser(app, admin, ['manager']), createUser(app, admin, ['agent'])]);
    acme = (await post('/companies', { name: `Acme ${run}` }).expect(201)).body;
    ravi = (await post('/contacts', { name: `Ravi ${run}`, email: `ravi-${run}@acme.example`, company: acme.number }).expect(201)).body;
    stages = (await get('/deal-stages').expect(200)).body.stages;
  });
  afterAll(() => app?.close());

  it('takes a deal from new to won', async () => {
    const made = await deal('Laptops', { contactId: ravi.id, value: '1250000.5', expectedClose: '2027-03-31' });
    expect(made).toMatchObject({
      number: 'OPP0001001',
      currency: 'INR',
      value: '1250000.50',
      expectedClose: '2027-03-31',
      stage: { name: 'New', kind: 'open' },
      company: { number: acme.number },
      contact: { name: ravi.name },
      owner: { id: sales.id },
      closedAt: null,
      canEdit: true,
      canAssign: false,
    });
    for (const name of ['Qualified', 'Proposal', 'Negotiation']) await send('patch', `/deals/${made.number}`, { stageId: stage(name) }).expect(200);
    const { body: won } = await send('patch', `/deals/${made.number}`, { stageId: stage('Won') }).expect(200);
    expect(won).toMatchObject({ stage: { name: 'Won', probability: 100 }, closedAt: expect.any(String) });

    const { body: log } = await get(`/deals/${made.number}/activity`).expect(200);
    expect(log[0]).toMatchObject({ action: 'created', changes: { stage: { to: 'New' }, company: { to: acme.name }, owner: { to: sales.name } } });
    expect(log.at(-1).changes).toEqual({ stage: { from: 'Negotiation', to: 'Won' } });
    expect(log).toHaveLength(5);

    // Opened again, it isn't closed any more.
    expect((await send('patch', `/deals/${made.number}`, { stageId: stage('Proposal') }).expect(200)).body.closedAt).toBeNull();
  });

  it('asks why a deal was lost, each time', async () => {
    const { number } = await deal('Printers');
    await send('patch', `/deals/${number}`, { stageId: stage('Lost') }).expect(400);
    const { body: lost } = await send('patch', `/deals/${number}`, { stageId: stage('Lost'), lostReason: 'Too dear' }).expect(200);
    expect(lost).toMatchObject({ lostReason: 'Too dear', closedAt: expect.any(String) });
    await send('patch', `/deals/${number}`, { lostReason: '' }).expect(400);
    // Correcting the reason leaves the day it closed.
    expect((await send('patch', `/deals/${number}`, { lostReason: 'Price' }).expect(200)).body).toMatchObject({ lostReason: 'Price', closedAt: lost.closedAt });
    expect((await send('patch', `/deals/${number}`, { stageId: stage('New') }).expect(200)).body).toMatchObject({ lostReason: '', closedAt: null });
    await send('patch', `/deals/${number}`, { stageId: stage('Lost') }).expect(400);
    await post('/deals', { title: 'Lost already', company: acme.number, stageId: stage('Lost') }).expect(400);
  });

  it('gives sales people no tickets, and nothing else of the desk', async () => {
    const { body: me } = await get('/me').expect(200);
    for (const table of ['incidents', 'requests', 'subtasks', 'problems', 'changes', 'assets', 'users', 'reports', 'slas', 'knowledge']) expect(me.access[table], table).toEqual({ read: false, create: false, write: false });
    expect(me.access.deals).toEqual({ read: true, create: true, write: true });

    const { body: categories } = await get('/categories', agent.cookie);
    const { body: ticket } = await post('/tickets', { type: 'incident', title: `Private ${run}`, description: 'x', priority: 'P3', categoryId: categories[0]?.id, company: acme.number }, agent.cookie).expect(201);
    await post('/tickets', { type: 'incident', title: 'Mine', description: 'x', priority: 'P3', categoryId: categories[0]?.id }).expect(403);
    for (const path of [`/tickets/${ticket.number}`, '/time/report', '/problems', '/changes', '/assets', '/subtasks', '/users', '/export/incidents?format=csv', '/organisation/limits', '/acl-rules']) {
      const { status } = await get(path);
      expect([403, 404], `${path} gave ${status}`).toContain(status);
    }
    const list = await get('/tickets');
    if (list.status === 200) expect(list.body.total).toBe(0);
    else expect(list.status).toBe(403);
    await send('patch', `/tickets/${ticket.number}`, { priority: 'P1' }).expect((r) => expect([403, 404]).toContain(r.status));
    await post(`/tickets/${ticket.number}/comments`, { body: 'hi' }).expect((r) => expect([403, 404]).toContain(r.status));
    const { body: found } = await get(`/search?q=${encodeURIComponent(`Private ${run}`)}`).expect(200);
    expect(JSON.stringify(found)).not.toContain(ticket.number);
  });

  it('shows sales people their own deals only, and managers every one', async () => {
    const mine = await deal('Mine');
    const theirs = await deal('Theirs', { value: 700 }, colleague.cookie);
    expect(await numbers('')).toContain(mine.number);
    expect(await numbers('')).not.toContain(theirs.number);
    expect(await numbers(`owner=${colleague.id}`)).toEqual([]);
    expect(await numbers('', manager.cookie)).toEqual(expect.arrayContaining([mine.number, theirs.number]));

    // Someone else's might as well not exist.
    for (const path of [`/deals/${theirs.number}`, `/deals/${theirs.id}`, `/deals/${theirs.number}/activity`]) await get(path).expect(404);
    await send('patch', `/deals/${theirs.number}`, { title: 'Taken' }).expect(404);
    expect((await get(`/search?q=${theirs.number}`).expect(200)).body).toMatchObject({ exact: null, groups: [] });
    await get(`/search/sys-id/${theirs.id}`).expect(404);
    expect((await get(`/search?q=${mine.number}`).expect(200)).body.exact).toMatchObject({ table: 'deals', url: `/crm/deals/${mine.number}` });
    const csv = (await get('/export/deals?format=csv').buffer(true).parse(binary).expect(200)).body.toString();
    expect(csv).toContain(mine.number);
    expect(csv).not.toContain(theirs.number);
    const total = (body: { stages: Stage[] }) => body.stages.reduce((n, s) => n + s.count!, 0);
    expect(total((await get('/deals/summary').expect(200)).body)).toBe((await numbers('')).length);

    // Only those who work every deal hand them out, and only to people who can see deals.
    await send('patch', `/deals/${mine.number}`, { ownerId: colleague.id }).expect(403);
    await send('patch', `/deals/${mine.number}`, { ownerId: null }).expect(403);
    await post('/deals', { title: 'For you', company: acme.number, ownerId: colleague.id }).expect(403);
    expect((await get('/deals/owners').expect(200)).body.map((p: { id: string }) => p.id)).toEqual([sales.id]);
    const owners = (await get('/deals/owners', manager.cookie).expect(200)).body.map((p: { id: string }) => p.id);
    expect(owners).toEqual(expect.arrayContaining([sales.id, colleague.id, manager.id]));
    expect(owners).not.toContain(agent.id);
    await send('patch', `/deals/${mine.number}`, { ownerId: agent.id }, manager.cookie).expect(400);
    await send('patch', `/deals/${mine.number}`, { ownerId: colleague.id }, manager.cookie).expect(200);
    await get(`/deals/${mine.number}`).expect(404);
    await get(`/deals/${mine.number}`, colleague.cookie).expect(200);
  });

  it('keeps deals from agents, other workspaces, and everyone once the CRM is off', async () => {
    const { number, id } = await deal('Secret');
    for (const path of ['/deals', `/deals/${number}`, '/deals/summary', '/deals/owners', '/deal-stages', '/export/deals?format=csv']) await get(path, agent.cookie).expect(403);
    await post('/deals', { title: 'Nope', company: acme.number }, agent.cookie).expect(403);
    await get(`/deals/${id}`, other).expect(404);
    await get(`/deals?company=${acme.id}`, other).expect(400);
    expect((await post('/deals', { title: 'Theirs', company: acme.id }, other)).status).toBe(400);
    const own = (await post('/companies', { name: 'Own' }, other).expect(201)).body;
    expect((await post('/deals', { title: 'Their stage', company: own.number, stageId: stage('New') }, other)).status).toBe(400);
    await send('patch', `/deal-stages/${stage('New')}`, { name: 'Taken' }, other).expect(404);

    await send('patch', '/organisation', { crmEnabled: false }, admin).expect(200);
    for (const [path, cookie] of [['/deals', sales.cookie], [`/deals/${number}`, manager.cookie], ['/deal-stages', admin]]) await get(path, cookie).expect(403);
    await post('/deal-stages', { name: 'Quiet', probability: 5 }, admin).expect(403);
    await send('patch', '/organisation', { crmEnabled: true }, admin).expect(200);
    await get(`/deals/${number}`).expect(200);
  });

  it('checks what a deal is given', async () => {
    for (const body of [{ value: '12.345' }, { value: '-5' }, { value: '1e5' }, { value: 'lots' }, { expectedClose: '2027-02-30' }, { stageId: randomUUID() }, { contactId: randomUUID() }, { company: 'ACC9999999' }, { currency: 'USD' }, { title: '' }]) {
      expect((await post('/deals', { title: 'Nope', company: acme.number, ...body })).status, JSON.stringify(body)).toBe(400);
    }
    await post('/deals', { title: 'No company' }).expect(400);
    const { number } = await deal('Exact', { value: '999999999999.99' });
    expect((await get(`/deals/${number}`).expect(200)).body.value).toBe('999999999999.99');
    expect((await send('patch', `/deals/${number}`, { value: '' }).expect(200)).body.value).toBeNull();
    // A contact who works elsewhere leaves with the company.
    const globex = (await post('/companies', { name: `Globex ${run}` }).expect(201)).body;
    await send('patch', `/deals/${number}`, { contactId: ravi.id }).expect(200);
    expect((await send('patch', `/deals/${number}`, { company: globex.number }).expect(200)).body).toMatchObject({ company: { number: globex.number }, contact: null });
  });

  it('filters, sorts and adds up by stage', async () => {
    const who = await createUser(app, admin, ['sales']);
    const [a, b, c] = [
      await deal('A', { value: '0.10', expectedClose: '2026-01-01' }, who.cookie),
      await deal('B', { value: '0.20', expectedClose: '2027-06-01', contactId: ravi.id }, who.cookie),
      await deal('C', { value: '10', stageId: stage('Won') }, who.cookie),
    ];
    expect(await numbers('', who.cookie)).toEqual([a.number, b.number, c.number]);
    expect(await numbers('sort=value&dir=desc', who.cookie)).toEqual([c.number, b.number, a.number]);
    expect(await numbers('sort=stage', who.cookie)).toEqual([a.number, b.number, c.number]);
    expect(await numbers('kind=open', who.cookie)).toEqual([a.number, b.number]);
    expect(await numbers(`stage=${stage('Won')}`, who.cookie)).toEqual([c.number]);
    expect(await numbers('closeBefore=2026-06-01', who.cookie)).toEqual([a.number]);
    expect(await numbers(`contact=${ravi.id}`, who.cookie)).toEqual([b.number]);
    expect(await numbers(`company=${acme.number}`, who.cookie)).toHaveLength(3);
    expect(await numbers(`q=${encodeURIComponent(acme.name)}`, who.cookie)).toHaveLength(3);
    const { body } = await get('/deals/summary?kind=open', who.cookie).expect(200);
    // Exact: 0.1 + 0.2 is 0.30, not 0.30000000000000004.
    expect(body.stages.find((s: Stage) => s.name === 'New')).toMatchObject({ count: 2, value: '0.30' });
    expect(body.stages.find((s: Stage) => s.name === 'Won')).toMatchObject({ count: 0, value: '0' });
  });

  it('lets admins set up the stages', async () => {
    const setup = await workspace('Stages');
    const names = (body: { stages: Stage[] }) => body.stages.map((s) => s.name);
    await post('/deal-stages', { name: 'Demo', probability: 40 }).expect(403);
    await post('/deal-stages', { name: 'Demo', probability: 40 }, manager.cookie).expect(403);
    const { body: added } = await post('/deal-stages', { name: 'Demo', probability: 40 }, setup).expect(201);
    expect(names(added)).toEqual(['New', 'Qualified', 'Proposal', 'Negotiation', 'Demo', 'Won', 'Lost']);
    await post('/deal-stages', { name: 'demo', probability: 40 }, setup).expect(409);
    const at = (name: string) => added.stages.find((s: Stage) => s.name === name).id;
    // How a deal ended isn't a chance any more.
    expect((await send('patch', `/deal-stages/${at('Won')}`, { name: 'Signed', probability: 60 }, setup).expect(200)).body.stages.find((s: Stage) => s.kind === 'won')).toMatchObject({ name: 'Signed', probability: 100 });

    const ids = [at('Demo'), ...added.stages.map((s: Stage) => s.id).filter((id: string) => id !== at('Demo'))];
    await send('put', '/deal-stages/order', { ids: ids.slice(1) }, setup).expect(400);
    expect(names((await send('put', '/deal-stages/order', { ids }, setup).expect(200)).body)[0]).toBe('Demo');

    const own = (await post('/companies', { name: 'Own' }, setup).expect(201)).body;
    const { body: first } = await post('/deals', { title: 'Starts at the start', company: own.number }, setup).expect(201);
    expect(first.stage.name).toBe('Demo');
    const remove = (name: string) => http().delete(`/api/deal-stages/${at(name)}`).set('Cookie', setup);
    expect((await remove('Demo').expect(409)).body.message).toContain('1 deal is in Demo');
    await remove('Lost').expect(409);
    await send('patch', `/deals/${first.number}`, { stageId: at('Proposal') }, setup).expect(200);
    expect(names((await remove('Demo').expect(200)).body)).not.toContain('Demo');

    await send('patch', '/organisation', { currency: 'XYZ' }, setup).expect(400);
    await send('patch', '/organisation', { currency: 'EUR' }, setup).expect(200);
    expect((await get(`/deals/${first.number}`, setup)).body.currency).toBe('EUR');
  });

  it('takes ownership rules on deals only', async () => {
    const rule = (body: object) => post('/acl-rules', { roles: ['agent'], description: '', ...body }, admin);
    await rule({ table: 'incidents', operation: 'read', condition: 'owned_by_me' }).expect(400);
    await rule({ table: 'deals', operation: 'read', condition: 'my_groups' }).expect(400);
    await rule({ table: 'deals', operation: 'create', condition: 'owned_by_me' }).expect(400);
    const { body: made } = await rule({ table: 'deals', operation: 'read', condition: 'owned_by_me' }).expect(201);
    // Reading their own isn't changing it.
    const { number } = await deal('For support', { ownerId: agent.id }, manager.cookie);
    expect(await numbers('', agent.cookie)).toEqual([number]);
    expect((await get(`/deals/${number}`, agent.cookie).expect(200)).body.canEdit).toBe(false);
    await send('patch', `/deals/${number}`, { title: 'Mine now' }, agent.cookie).expect(403);
    await http().delete(`/api/acl-rules/${made.id}`).set('Cookie', admin).expect(204);
  });

  it('goes along in a clone, without its words when masked', async () => {
    const made = await deal('Hush', { contactId: ravi.id, description: `Hush words ${run}`, value: '42' });
    await send('patch', `/deals/${made.number}`, { stageId: stage('Lost'), lostReason: `Hush reason ${run}` }).expect(200);
    const email = `deal-copy-${run}@example.com`;
    const file = (await get('/clones/export?mode=test&maskText=true', admin).buffer(true).parse(binary).expect(200)).body as Buffer;
    let req = http().post('/api/clones/restore').set('Cookie', admin).attach('file', file, 'workspace.flowdesk-clone');
    for (const [k, v] of Object.entries({ name: `Deal copy ${run}`, trust: 'true', adminName: 'Copy Admin', adminEmail: email, adminPassword: 'copy-password-123' })) req = req.field(k, v);
    const restored = await req;
    expect(restored.status, JSON.stringify(restored.body)).toBe(201);
    const copy = await signIn(app, email, 'copy-password-123');
    const { body: there } = await get(`/deals/${made.number}`, copy).expect(200);
    expect(there).toMatchObject({ title: `Deal ${made.number}`, value: '42.00', stage: { name: 'Lost' }, contact: { name: expect.stringMatching(/^Contact/) } });
    expect(there.stage.id).not.toBe(stage('Lost'));
    const { body: log } = await get(`/deals/${made.number}/activity`, copy).expect(200);
    expect(JSON.stringify([there, log])).not.toMatch(new RegExp(`(Hush|Acme|Ravi|words|reason) ?.* ${run}`));
    // The next deal doesn't take a number the copy has already.
    const at = (await get('/companies?pageSize=1', copy)).body.items[0].number;
    expect(await numbers('', copy)).not.toContain((await post('/deals', { title: 'Next', company: at }, copy).expect(201)).body.number);
  });
});
