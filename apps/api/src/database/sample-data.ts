// Loads a small set of sample people, tickets, approvals and articles, to try FlowDesk with.
// People are written to the database directly (as the seed writes the first admin); everything
// else goes through the running API as those people, so numbers, routing, SLA clocks, approvals
// and history come out as they would in use. Runs once: it stops if the samples are already there.
//
//   SAMPLE_PASSWORD=<12+ chars> pnpm db:samples            (dev, against the API on :3000)
//   inside the pilot's api container: npx tsx src/database/sample-data.ts
import { PasswordHasher } from '@nestjs/authentication';
import { asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { normalizeEmail } from '../users/normalize-email.js';
import * as schema from './schema.js';
import { organisations, tickets, users, type Role } from './schema.js';

const API = (process.env.SAMPLE_API_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`) + '/api';

interface Person {
  key: string;
  name: string;
  roles: Role[];
}

/** Everyone signs in with SAMPLE_PASSWORD at <first>.<last>@example.com. */
const PEOPLE: Person[] = [
  { key: 'asha', name: 'Asha Rao', roles: ['admin', 'manager', 'agent', 'list_editor'] },
  { key: 'rahul', name: 'Rahul Menon', roles: ['manager', 'agent', 'approver'] },
  { key: 'vikram', name: 'Vikram Shah', roles: ['agent'] },
  { key: 'neha', name: 'Neha Iyer', roles: ['agent'] },
  { key: 'priya', name: 'Priya Nair', roles: ['approver'] },
  { key: 'arjun', name: 'Arjun Mehta', roles: ['requester'] },
  { key: 'kavya', name: 'Kavya Pillai', roles: ['requester'] },
  { key: 'rohan', name: 'Rohan Das', roles: ['requester'] },
];
const emailOf = (p: Person) => normalizeEmail(`${p.name.toLowerCase().replace(' ', '.')}@example.com`);

type Cookie = string;

async function call<T = any>(cookie: Cookie | null, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: { ...(cookie && { cookie }), ...(body !== undefined && { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

async function signIn(email: string, password: string): Promise<Cookie> {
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

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const password = process.env.SAMPLE_PASSWORD;
  if (!databaseUrl) throw new Error('Set DATABASE_URL');
  if (!password || password.length < 12) throw new Error('Set SAMPLE_PASSWORD (12+ characters): every sample person signs in with it');

  const db = drizzle({ connection: databaseUrl, schema });
  const ids: Record<string, string> = {};
  try {
    // People who are already there are kept (a run that stopped part way); with tickets, it's done.
    const passwordHash = await new PasswordHasher().hash(password);
    // The samples join the first workspace: the one the seed made.
    const [org] = await db.select({ id: organisations.id }).from(organisations).orderBy(asc(organisations.createdAt)).limit(1);
    if (!org) throw new Error('No workspace yet: run pnpm db:seed first');
    for (const p of PEOPLE) {
      const existing = await db.query.users.findFirst({ where: eq(users.email, emailOf(p)) });
      const [row] = existing
        ? [existing]
        : await db
            .insert(users)
            .values({ orgId: org.id, email: emailOf(p), name: p.name, roles: p.roles, passwordHash, emailVerified: true, passwordChangeRequired: false })
            .returning({ id: users.id });
      ids[p.key] = row.id;
    }
    if (await db.query.tickets.findFirst({ where: eq(tickets.requesterId, ids.arjun) })) {
      console.log('The samples are already loaded; nothing to do.');
      return;
    }
  } finally {
    await db.$client.end();
  }

  const as: Record<string, Cookie> = {};
  for (const p of PEOPLE) as[p.key] = await signIn(emailOf(p), password);

  // Groups: members and managers.
  const groups = await call<{ id: string; name: string }[]>(as.asha, 'GET', '/groups');
  const group = (name: string) => groups.find((g) => g.name === name)!.id;
  const members: [string, string[]][] = [
    ['Service Desk', ['asha']],
    ['Desktop Support', ['vikram', 'rahul']],
    ['Network Team', ['neha', 'rahul']],
    ['Application Support', ['neha', 'asha']],
  ];
  for (const [name, keys] of members) for (const key of keys) await call(as.asha, 'PUT', `/groups/${group(name)}/members/${ids[key]}`);
  await call(as.asha, 'PATCH', `/groups/${group('Desktop Support')}`, { managerId: ids.rahul });
  await call(as.asha, 'PATCH', `/groups/${group('Network Team')}`, { managerId: ids.rahul });
  await call(as.asha, 'PATCH', `/groups/${group('Service Desk')}`, { managerId: ids.asha });
  await call(as.asha, 'PATCH', `/groups/${group('Application Support')}`, { managerId: ids.asha });

  // Approvers on the catalog items that need approval; the folder access goes through two steps.
  const items = await call<{ id: string; name: string; requiresApproval: boolean }[]>(as.asha, 'GET', '/catalog-items?all=true');
  const item = (name: string) => items.find((i) => i.name === name)!.id;
  await call(as.asha, 'PATCH', `/catalog-items/${item('New laptop')}`, { approverIds: [ids.priya] });
  await call(as.asha, 'PATCH', `/catalog-items/${item('Software installation')}`, { approverIds: [ids.priya] });
  await call(as.asha, 'PATCH', `/catalog-items/${item('Access to a shared folder or system')}`, { approverIds: [ids.rahul, ids.priya] });

  const categories = await call<{ id: string; name: string }[]>(as.asha, 'GET', '/categories');
  const category = (name: string) => categories.find((c) => c.name === name)!.id;

  const raise = (who: string, body: Record<string, unknown>) => call<{ number: string }>(as[who], 'POST', '/tickets', body).then((t) => t.number);
  const assign = (ref: string, who: string) => call(as[who], 'PATCH', `/tickets/${ref}`, { assigneeId: ids[who] });
  const move = (ref: string, who: string, to: string, note?: string) => call(as[who], 'POST', `/tickets/${ref}/transitions`, { to, note });
  const say = (ref: string, who: string, body: string, internal = false) => call(as[who], 'POST', `/tickets/${ref}/comments`, { body, internal });
  const decide = (ref: string, who: string, decision: 'approve' | 'reject', comment?: string) =>
    call(as[who], 'POST', `/tickets/${ref}/approvals`, { decision, comment });
  const incident = (who: string, title: string, description: string, priority: string, cat: string) =>
    raise(who, { type: 'incident', title, description, priority, categoryId: category(cat) });
  const request = (who: string, name: string, formData: Record<string, unknown>, description = '') =>
    raise(who, { type: 'service_request', title: name, description, catalogItemId: item(name), formData });

  // Incidents, from just raised to closed.
  const vpn = await incident('arjun', 'VPN drops every few minutes', 'Since this morning the VPN disconnects every 5–10 minutes when working from home.', 'P2', 'Network');
  await assign(vpn, 'neha');
  await move(vpn, 'neha', 'in_progress');
  await say(vpn, 'neha', 'Thanks Arjun. Could you tell me which VPN client version you have? It shows under Help, About.');
  await say(vpn, 'arjun', "It's version 5.2.1.");
  await say(vpn, 'neha', 'Gateway logs show idle timeouts for 5.2.x clients. Checking the keep-alive setting.', true);

  const fan = await incident('kavya', 'Laptop fan loud and the case gets very hot', 'The fan runs at full speed all day and the laptop is too hot to keep on my lap.', 'P3', 'Hardware');
  await assign(fan, 'vikram');
  await move(fan, 'vikram', 'in_progress');
  await say(fan, 'vikram', 'The fan is failing. I have ordered a replacement; I will swap it as soon as it arrives.');
  await move(fan, 'vikram', 'on_hold', 'Waiting for the replacement fan from the vendor');

  const outlook = await incident('rohan', "Outlook can't connect for the finance team", 'Nobody in finance can send or receive email since 9:30.', 'P1', 'Email & Collaboration');
  await assign(outlook, 'neha');
  await move(outlook, 'neha', 'in_progress');
  await say(outlook, 'neha', 'An expired certificate on the mail relay. Renewing it now.', true);
  await move(outlook, 'neha', 'resolved', 'Renewed the mail relay certificate; finance mailboxes reconnected at 10:05.');
  await move(outlook, 'rohan', 'closed');

  const excel = await incident('kavya', 'Excel crashes when opening large files', 'Files over about 50 MB close Excel straight away.', 'P3', 'Software');
  await assign(excel, 'neha');
  await move(excel, 'neha', 'in_progress');
  await move(excel, 'neha', 'resolved', 'Switched Office to the 64-bit build; the large files open now. Please confirm on your side.');

  const hr = await incident('arjun', "Can't sign in to the HR portal", 'It says my account is locked after I changed my password.', 'P2', 'Access & Accounts');
  await assign(hr, 'asha');
  await move(hr, 'asha', 'in_progress');
  await say(hr, 'asha', 'I have unlocked the account. Please try again in a few minutes and let me know.');

  await incident('rohan', 'Wi-Fi weak in meeting room 4B', 'Video calls freeze in 4B; the signal drops to one bar.', 'P3', 'Network');
  await incident('arjun', 'Update my desk phone extension in the directory', 'My extension changed from 2214 to 2241.', 'P4', 'Other');
  // Logged by the desk from a phone call.
  const monitor = await raise('asha', {
    type: 'incident',
    title: 'Second monitor flickers',
    description: 'Called the desk: the second monitor flickers every few seconds.',
    priority: 'P4',
    categoryId: category('Hardware'),
    requesterId: ids.kavya,
  });
  await assign(monitor, 'vikram');

  // Service requests through approval.
  await request('kavya', 'New laptop', { model: 'Developer', justification: 'Starting on the data platform team next month.' });

  const vscode = await request('arjun', 'Software installation', { software: 'Visual Studio Code', justification: 'Needed for the reporting scripts.' });
  await decide(vscode, 'priya', 'approve');
  await assign(vscode, 'neha');
  await move(vscode, 'neha', 'in_progress');

  const folder = await request('rohan', 'Access to a shared folder or system', { system: 'Finance\\Budgets 2027', justification: 'Preparing next year’s budget.' });
  await decide(folder, 'rahul', 'approve', 'Fine by me.');

  const photoshop = await request('kavya', 'Software installation', { software: 'Adobe Photoshop', justification: 'Editing images for the intranet.' });
  await decide(photoshop, 'priya', 'reject', 'Please use Canva, which we already license for the intranet team.');

  const reset = await request('rohan', 'Password reset', { system: 'SAP' });
  await assign(reset, 'asha');
  await move(reset, 'asha', 'in_progress');
  await move(reset, 'asha', 'resolved', 'Sent a temporary SAP password to your phone.');
  await move(reset, 'rohan', 'closed');

  // Help articles.
  await call(as.asha, 'POST', '/kb/articles', {
    title: 'Fix VPN drops when working from home',
    body: '1. Update the VPN client to the latest version from the Software Centre.\n2. Plug in or move closer to your router.\n3. If it still drops, report an incident under Network and say which client version you have.',
    categoryId: category('Network'),
    status: 'published',
  });
  await call(as.asha, 'POST', '/kb/articles', {
    title: 'Open very large Excel files',
    body: 'Workbooks over about 50 MB can close Excel on the 32-bit build. Check File, Account, About Excel: if it says 32-bit, ask the desk to switch you to 64-bit Office.',
    categoryId: category('Software'),
    status: 'published',
  });

  console.log(`Loaded ${PEOPLE.length} people, 13 tickets and 2 articles. Sign in as any of them with SAMPLE_PASSWORD:`);
  for (const p of PEOPLE) console.log(`  ${emailOf(p).padEnd(28)} ${p.roles.join(', ')}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
