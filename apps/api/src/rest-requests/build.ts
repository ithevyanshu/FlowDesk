// From a request, one of its methods and the words to fill in, to what goes over the wire.
import type { HttpMethod, NameValue, restMethods, restRequests } from '../database/schema.js';

type Request = Pick<typeof restRequests.$inferSelect, 'url' | 'auth' | 'authName' | 'headers'>;
type Method = Pick<typeof restMethods.$inferSelect, 'method' | 'path' | 'query' | 'headers' | 'bodyType' | 'body'>;
export interface Outgoing {
  url: URL;
  method: HttpMethod;
  headers: Record<string, string>;
  body: string | null;
}
/** Why it can't be sent as it is, in words for the admin. */
export class CannotBuild extends Error {}

const WORD = /\{\{\s*([^{}]*?)\s*\}\}/g;
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Set by the call itself, or by how it signs in. */
const OURS = /^(host|content-length|transfer-encoding|connection|keep-alive|upgrade|te|trailer|expect|proxy-.*)$/i;

/** Every {{word}} in a method, once each, in the order they come. */
export function wordsIn(m: Pick<Method, 'path' | 'query' | 'headers' | 'bodyType' | 'body'>): string[] {
  const texts = [m.path, ...[...m.query, ...m.headers].flatMap((p) => [p.name, p.value]), m.bodyType === 'none' ? '' : m.body];
  return [...new Set(texts.flatMap((t) => [...t.matchAll(WORD)].map((x) => x[1])))];
}

export function headerProblem({ name, value }: NameValue, signsIn = false): string | null {
  if (!TOKEN.test(name)) return `“${name}” can’t be the name of a header`;
  if (OURS.test(name)) return `FlowDesk sets the ${name} header itself`;
  if (!signsIn && /^authorization$/i.test(name)) return 'Use Sign-in for the Authorization header: it’s kept encrypted there';
  return CONTROL.test(value) ? `The ${name} header can’t hold line breaks` : null;
}

const hasBody = (method: HttpMethod) => method !== 'GET' && method !== 'HEAD';
const inJson = (text: string) => JSON.stringify(text).slice(1, -1);
const asIs = (text: string) => text;

/** Values can come from people outside, such as a ticket's title: each is escaped for where it lands, so it stays a value. */
export function build(request: Request, method: Method, secret: string | null, values: Record<string, string>): Outgoing {
  const fill = (text: string, escape: (value: string) => string) =>
    text.replace(WORD, (_, word: string) => {
      if (!Object.hasOwn(values, word)) throw new CannotBuild(`There’s no value for {{${word}}}`);
      return escape(values[word]);
    });

  const base = new URL(request.url);
  const path = fill(method.path, encodeURIComponent);
  // A path of dots would climb to another part of their API.
  if (path.split('/').some((part) => /^(\.|%2e){1,2}$/i.test(part))) throw new CannotBuild('The path can’t have “.” or “..” as one of its parts');
  const url = new URL(base);
  url.pathname = [base.pathname.replace(/\/+$/, ''), path.replace(/^\/+/, '')].filter(Boolean).join('/');
  for (const q of method.query) url.searchParams.append(fill(q.name, asIs), fill(q.value, asIs));

  const headers: Record<string, string> = { accept: 'application/json, text/*;q=0.9, */*;q=0.5', 'user-agent': 'FlowDesk/1' };
  let body: string | null = null;
  if (hasBody(method.method) && method.bodyType !== 'none') {
    if (method.bodyType === 'json') {
      body = fill(method.body, inJson);
      try {
        JSON.parse(body);
      } catch {
        throw new CannotBuild('The body isn’t valid JSON once its words are filled in');
      }
    } else body = fill(method.body, method.bodyType === 'form' ? encodeURIComponent : asIs);
    headers['content-type'] = { json: 'application/json', form: 'application/x-www-form-urlencoded', text: 'text/plain; charset=utf-8' }[method.bodyType];
  }
  // The method's own come last, so they win over the request's.
  for (const h of [...request.headers, ...method.headers]) {
    const filled = { name: h.name, value: fill(h.value, asIs) };
    const problem = headerProblem(filled);
    if (problem) throw new CannotBuild(problem);
    headers[filled.name.toLowerCase()] = filled.value;
  }
  if (body !== null || hasBody(method.method)) headers['content-length'] = String(Buffer.byteLength(body ?? ''));
  if (request.auth !== 'none') {
    if (!secret) throw new CannotBuild('Its password or key is missing. Enter it again');
    if (request.auth === 'basic') headers.authorization = `Basic ${Buffer.from(`${request.authName}:${secret}`).toString('base64')}`;
    else if (request.auth === 'bearer') headers.authorization = `Bearer ${secret}`;
    else headers[request.authName.toLowerCase()] = secret;
  }
  return { url, method: method.method, headers, body };
}

/** Some systems repeat what they were sent: whatever signs in is blanked out of what's shown. */
export function withoutSecret(text: string, request: Pick<Request, 'auth' | 'authName'>, secret: string | null) {
  if (!secret) return text;
  const forms = [secret, inJson(secret), encodeURIComponent(secret), Buffer.from(`${request.authName}:${secret}`).toString('base64')];
  return [...new Set(forms)].sort((a, b) => b.length - a.length).reduce((t, form) => t.split(form).join('••••••'), text);
}
