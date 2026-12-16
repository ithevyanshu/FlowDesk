import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createApp, createUser, signInAdmin } from './helpers.js';

type TestUser = Awaited<ReturnType<typeof createUser>>;
interface Summary {
  slug: string;
  title: string;
  status: string;
  excerpt: string;
}

describe('Knowledge base (e2e)', () => {
  let app: INestApplication<App>;
  let admin: string;
  let requester: TestUser;
  let agent: TestUser;
  const http = () => request(app.getHttpServer());
  // A word no other article has, so searches here find only this file's articles.
  const word = `zq${Date.now().toString(36)}`;

  beforeAll(async () => {
    app = await createApp();
    admin = await signInAdmin(app);
    [requester, agent] = await Promise.all([createUser(app, admin), createUser(app, admin, ['agent'])]);
  });

  afterAll(() => app?.close());

  const write = (body: Record<string, unknown>, who = agent) => http().post('/api/kb/articles').set('Cookie', who.cookie).send(body);
  const search = async (who: TestUser, query: Record<string, string>) =>
    (await http().get('/api/kb/articles').query(query).set('Cookie', who.cookie).expect(200)).body as Summary[];

  it('lets the desk write articles, and keeps drafts from requesters', async () => {
    const { body: draft } = await write({ title: `Draft about ${word}`, body: `Not ready yet: ${word} steps go here.` }).expect(201);
    expect(draft).toMatchObject({ status: 'draft', slug: `draft-about-${word}`, publishedAt: null, canEdit: true });

    expect((await search(agent, { q: word })).map((a) => a.slug)).toContain(draft.slug);
    expect(await search(requester, { q: word })).toEqual([]);
    await http().get(`/api/kb/articles/${draft.slug}`).set('Cookie', requester.cookie).expect(404);
    // Asking for drafts doesn't help a requester either.
    expect(await search(requester, { q: word, status: 'draft' })).toEqual([]);

    const { body: published } = await http()
      .patch(`/api/kb/articles/${draft.slug}`)
      .set('Cookie', agent.cookie)
      .send({ status: 'published' })
      .expect(200);
    expect(published.publishedAt).not.toBeNull();
    const { body: read } = await http().get(`/api/kb/articles/${draft.slug}`).set('Cookie', requester.cookie).expect(200);
    expect(read).toMatchObject({ title: `Draft about ${word}`, canEdit: false });
  });

  it('refuses writes from requesters, and invalid articles', async () => {
    await write({ title: 'My own article', body: 'Requesters cannot publish articles here.' }, requester).expect(403);
    await write({ title: 'Hi', body: 'too short' }).expect(400);
  });

  it('gives each article its own slug, kept when the title changes', async () => {
    const make = () => write({ title: `Same title ${word}`, body: 'Two articles may share a title.', status: 'published' }).expect(201);
    const first = (await make()).body;
    const second = (await make()).body;
    expect(second.slug).toBe(`${first.slug}-2`);
    const { body } = await http().patch(`/api/kb/articles/${first.slug}`).set('Cookie', agent.cookie).send({ title: `Renamed ${word}` }).expect(200);
    expect(body).toMatchObject({ slug: first.slug, title: `Renamed ${word}` });
  });

  it('finds articles by any word of a description, title matches first, as the user types', async () => {
    await write({ title: `Body mention ${word}`, body: `The monitor flickers. Mentions ${word}rocket only here.`, status: 'published' }).expect(201);
    await write({ title: `${word}rocket in the title`, body: 'The title says it all, and the body does not.', status: 'published' }).expect(201);

    const found = await search(requester, { q: `my ${word}rock keeps failing` }); // a prefix, among other words
    expect(found.slice(0, 2).map((a) => a.title)).toEqual([`${word}rocket in the title`, `Body mention ${word}`]);
    expect(found[0].excerpt).toBe('The title says it all, and the body does not.');
  });

  it('suggests the seeded VPN article for a ticket title', async () => {
    const found = await search(requester, { q: "VPN won't connect from home", limit: '3' });
    expect(found[0].slug).toBe('wi-fi-or-vpn-will-not-connect');
  });

  it('hides archived articles from everyone but a desk that asks for them', async () => {
    const { body } = await write({ title: `Old way ${word}`, body: 'This procedure is out of date now.', status: 'published' }).expect(201);
    await http().patch(`/api/kb/articles/${body.slug}`).set('Cookie', agent.cookie).send({ status: 'archived' }).expect(200);
    expect((await search(requester, { q: `old ${word}` })).map((a) => a.slug)).not.toContain(body.slug);
    expect((await search(agent, { q: `old ${word}` })).map((a) => a.slug)).not.toContain(body.slug);
    expect((await search(agent, { q: `old ${word}`, status: 'archived' })).map((a) => a.slug)).toContain(body.slug);
    await http().get(`/api/kb/articles/${body.slug}`).set('Cookie', requester.cookie).expect(404);
  });

  it('answers a search of punctuation with nothing, and rejects a bad slug', async () => {
    expect(await search(requester, { q: "'&|!:*" })).toEqual([]);
    await http().get('/api/kb/articles/..%2Fetc').set('Cookie', requester.cookie).expect(400);
  });
});
