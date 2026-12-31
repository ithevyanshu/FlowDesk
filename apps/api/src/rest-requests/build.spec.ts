import type { HttpMethod, NameValue, RestAuth, RestBody } from '../database/schema.js';
import { build, headerProblem, withoutSecret, wordsIn } from './build.js';

const request = (over: object = {}) => ({ url: 'https://api.example.com/v2/', auth: 'none' as RestAuth, authName: '', headers: [] as NameValue[], ...over });
const method = (over: object = {}) => ({ method: 'GET' as HttpMethod, path: '', query: [] as NameValue[], headers: [] as NameValue[], bodyType: 'none' as RestBody, body: '', ...over });

describe('what a REST request sends', () => {
  it('adds the path and query to the address, with values escaped', () => {
    const { url } = build(request(), method({ path: '/users/{{ id }}/notes', query: [{ name: 'q', value: '{{text}}' }] }), null, { id: 'a/b?c', text: 'x&y=1' });
    expect(url.href).toBe('https://api.example.com/v2/users/a%2Fb%3Fc/notes?q=x%26y%3D1');
    expect(build(request({ url: 'https://api.example.com' }), method(), null, {}).url.href).toBe('https://api.example.com/');
  });

  it('keeps a value from changing the path, the body or the headers', () => {
    expect(() => build(request(), method({ path: 'users/{{id}}/x' }), null, { id: '..' })).toThrow('path');
    expect(() => build(request(), method({ path: '%2e%2e/admin' }), null, {})).toThrow('path');
    // Another server can't be named in the path either.
    expect(build(request(), method({ path: '//evil.example.net/x' }), null, {}).url.host).toBe('api.example.com');
    const json = build(request(), method({ method: 'POST', bodyType: 'json', body: '{"title":"{{t}}","role":"user"}' }), null, { t: 'x","role":"admin' });
    expect(JSON.parse(json.body!)).toEqual({ title: 'x","role":"admin', role: 'user' });
    const form = build(request(), method({ method: 'POST', bodyType: 'form', body: 't={{t}}' }), null, { t: 'a&b=c' });
    expect(form.body).toBe('t=a%26b%3Dc');
    expect(() => build(request(), method({ headers: [{ name: 'X-Note', value: '{{t}}' }] }), null, { t: 'a\r\nX-Evil: 1' })).toThrow('line breaks');
  });

  it('signs in, and doesn’t show how', () => {
    const basic = request({ auth: 'basic', authName: 'me' });
    const sent = build(basic, method(), 'p"w', {}).headers.authorization;
    expect(sent).toBe(`Basic ${Buffer.from('me:p"w').toString('base64')}`);
    expect(withoutSecret(`${sent} p"w p\\"w`, basic, 'p"w')).toBe('Basic •••••• •••••• ••••••');
    expect(build(request({ auth: 'bearer' }), method(), 'tok', {}).headers.authorization).toBe('Bearer tok');
    expect(build(request({ auth: 'header', authName: 'X-Api-Key' }), method(), 'k', {}).headers['x-api-key']).toBe('k');
    expect(() => build(request({ auth: 'bearer' }), method(), null, {})).toThrow('missing');
  });

  it('has no body for GET, and says what’s missing or wrong', () => {
    expect(build(request(), method({ bodyType: 'json', body: '{}' }), null, {}).body).toBeNull();
    expect(() => build(request(), method({ path: '{{id}}' }), null, {})).toThrow('{{id}}');
    expect(() => build(request(), method({ path: '{{constructor}}' }), null, {})).toThrow('{{constructor}}');
    expect(() => build(request(), method({ method: 'POST', bodyType: 'json', body: '{"n":{{n}}}' }), null, { n: 'x' })).toThrow('JSON');
    expect(wordsIn(method({ path: '{{a}}/{{b}}', query: [{ name: 'q', value: '{{a}}' }], bodyType: 'json', body: '{{c}}' }))).toEqual(['a', 'b', 'c']);
  });

  it('refuses headers that aren’t the admin’s to set', () => {
    for (const name of ['Host', 'content-length', 'Transfer-Encoding', 'Proxy-Authorization', 'Authorization', 'a b', '']) expect(headerProblem({ name, value: 'x' })).toBeTruthy();
    expect(headerProblem({ name: 'X-Team', value: 'IT' })).toBeNull();
  });
});
