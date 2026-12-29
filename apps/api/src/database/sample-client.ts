// What the sample data scripts share: calling the running API as the sample people.
import { normalizeEmail } from '../users/normalize-email.js';

const API = (process.env.SAMPLE_API_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`) + '/api';

/** The sample people's addresses: <first>.<last>@example.com. */
export const sampleEmail = (name: string) => normalizeEmail(`${name.toLowerCase().replace(' ', '.')}@example.com`);

export type Cookie = string;

export async function call<T = any>(cookie: Cookie | null, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: { ...(cookie && { cookie }), ...(body !== undefined && !(body instanceof FormData) && { 'content-type': 'application/json' }) },
    body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export async function signIn(email: string, password: string): Promise<Cookie> {
  const res = await fetch(`${API}/auth/sign-in`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`Sign-in for ${email}: ${res.status} ${await res.text()}`);
  // __Host-sid over HTTPS; plain sid when COOKIE_SECURE=false (the pilot on the LAN).
  const sid = res.headers.getSetCookie().find((c) => /^(__Host-)?sid=/.test(c));
  if (!sid) throw new Error(`Sign-in for ${email}: no session cookie`);
  return sid.split(';')[0];
}
