// Loads sample customers to try the CRM with: companies, contacts, deals, follow-ups, and tickets,
// assets and time for them. Run it after sample-data.ts, whose people do the work here. Like that
// script it goes through the running API, turns the CRM on if it's off, and adds everything once.
// One customer can sign in to the customer portal; run it again to add that to customers loaded before.
//
//   pnpm db:samples:crm                                    (dev, against the API on :3000)
//   inside the pilot's api container: npx tsx src/database/sample-crm.ts
//
// Every customer's address ends in .example, which can never belong to anyone.
import { PasswordHasher } from '@nestjs/authentication';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { dayIn, daysBefore } from '../crm/days.js';
import { call, sampleEmail, signIn, type Cookie } from './sample-client.js';
import * as schema from './schema.js';
import { users } from './schema.js';

const WORKERS = { asha: 'Asha Rao', rahul: 'Rahul Menon', vikram: 'Vikram Shah', neha: 'Neha Iyer' };
/** Added here: someone who only sells. */
const SELLER = 'Sana Kapoor';
/** The contact who signs in to the customer portal, and sees what everyone at their company raised. */
const PORTAL = { name: 'Meera Krishnan', email: 'meera.krishnan@brightleaf.example' };

const COMPANIES = [
  { key: 'brightleaf', name: 'Brightleaf Retail', status: 'customer', domain: 'brightleaf.example', industry: 'Retail', address: '14 MG Road, Bengaluru 560001', description: '42 stores across Karnataka and Kerala. Managed support for store networks and tills.', owner: 'asha' },
  { key: 'meridian', name: 'Meridian Hospitals', status: 'customer', domain: 'meridianhospitals.example', industry: 'Healthcare', address: '8 Anna Salai, Chennai 600002', description: 'Three hospitals. Outages at the front desk are urgent at any hour.', owner: 'sana' },
  { key: 'meridianLabs', name: 'Meridian Diagnostics', status: 'customer', domain: 'meridiandiagnostics.example', industry: 'Healthcare', address: '22 Velachery Road, Chennai 600042', description: 'The laboratory arm of Meridian Hospitals.', owner: 'sana', parent: 'meridian' },
  { key: 'kaveri', name: 'Kaveri Logistics', status: 'customer', domain: 'kaverilogistics.example', industry: 'Logistics', address: '5 Port Road, Kochi 682003', description: 'Warehouses in Kochi, Hubballi and Pune.', owner: 'asha' },
  { key: 'northpeak', name: 'Northpeak Finance', status: 'prospect', domain: 'northpeak.example', industry: 'Financial services', address: 'Bandra Kurla Complex, Mumbai 400051', description: 'Looking to replace their current support provider this year.', owner: 'sana' },
  { key: 'saffron', name: 'Saffron Studios', status: 'prospect', domain: 'saffronstudios.example', industry: 'Media', address: '31 Film Nagar, Hyderabad 500033', description: 'A film and advertising studio of 60 people.', owner: 'sana' },
  { key: 'greenfield', name: 'Greenfield Schools', status: 'prospect', domain: 'greenfieldschools.example', industry: 'Education', address: '9 Aundh Road, Pune 411007', description: '', owner: 'asha' },
  { key: 'oldtown', name: 'Oldtown Textiles', status: 'former', domain: 'oldtowntextiles.example', industry: 'Manufacturing', address: 'Mill Road, Coimbatore 641001', description: 'Took support in-house when their contract ended.', owner: 'asha' },
] as const;
type CompanyKey = (typeof COMPANIES)[number]['key'];

const CONTACTS = [
  { key: 'meera', name: 'Meera Krishnan', company: 'brightleaf', jobTitle: 'Head of IT', phone: '+91 00000 00101' },
  { key: 'dev', name: 'Dev Patil', company: 'brightleaf', jobTitle: 'Store Systems Manager', phone: '+91 00000 00102' },
  { key: 'farah', name: 'Farah Sheikh', company: 'meridian', jobTitle: 'Chief Information Officer', phone: '+91 00000 00103', notes: 'Prefers a call before 10:00.' },
  { key: 'thomas', name: 'Thomas George', company: 'meridian', jobTitle: 'IT Operations Lead', phone: '+91 00000 00104' },
  { key: 'lata', name: 'Lata Subramanian', company: 'meridianLabs', jobTitle: 'Lab Systems Manager', phone: '+91 00000 00105' },
  { key: 'imran', name: 'Imran Qureshi', company: 'kaveri', jobTitle: 'Warehouse Systems Lead', phone: '+91 00000 00106' },
  { key: 'nisha', name: 'Nisha Verma', company: 'kaveri', jobTitle: 'Finance Controller', phone: '+91 00000 00107', noPhone: true },
  { key: 'aditya', name: 'Aditya Bose', company: 'northpeak', jobTitle: 'VP Technology', phone: '+91 00000 00108' },
  { key: 'pooja', name: 'Pooja Reddy', company: 'saffron', jobTitle: 'Studio Manager', phone: '+91 00000 00109' },
  { key: 'samuel', name: 'Samuel Joseph', company: 'greenfield', jobTitle: 'Administrator', phone: '+91 00000 00110' },
  { key: 'gita', name: 'Gita Rajan', company: 'oldtown', jobTitle: 'Operations Manager', phone: '', noEmail: true },
  { key: 'karthik', name: 'Karthik Balan', company: 'brightleaf', jobTitle: 'IT Coordinator', phone: '', active: false },
] as const;
type ContactKey = (typeof CONTACTS)[number]['key'];

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const password = process.env.SAMPLE_PASSWORD;
  if (!databaseUrl) throw new Error('Set DATABASE_URL');
  if (!password) throw new Error('Set SAMPLE_PASSWORD, the one the sample people were loaded with');

  const ids: Record<string, string> = {};
  const as: Record<string, Cookie> = {};
  const db = drizzle({ connection: databaseUrl, schema });
  try {
    const person = (name: string) => db.query.users.findFirst({ where: eq(users.email, sampleEmail(name)) });
    for (const [key, name] of Object.entries(WORKERS)) {
      const row = await person(name);
      if (!row) throw new Error(`${name} isn’t here yet: load the sample people first, with pnpm db:samples`);
      ids[key] = row.id;
    }
    as.asha = await signIn(sampleEmail(WORKERS.asha), password);
    await call(as.asha, 'PATCH', '/organisation', { crmEnabled: true });
    const { items } = await call<{ items: { name: string }[] }>(as.asha, 'GET', `/companies?q=${encodeURIComponent(COMPANIES[0].name)}`);
    if (items.some((c) => c.name === COMPANIES[0].name)) {
      console.log('The sample customers are already here, so none were added. (If an earlier run stopped part way, some may be missing.)');
      as.neha = await signIn(sampleEmail(WORKERS.neha), password);
      await portal(as.asha, as.neha, ids.neha, password);
      return;
    }
    const asha = await person(WORKERS.asha);
    let seller = await person(SELLER);
    if (!seller) {
      const passwordHash = await new PasswordHasher().hash(password);
      [seller] = await db.insert(users).values({ orgId: asha!.orgId, email: sampleEmail(SELLER), name: SELLER, roles: ['sales'], passwordHash, emailVerified: true }).returning();
    }
    ids.sana = seller.id;
  } finally {
    await db.$client.end();
  }
  for (const key of ['rahul', 'vikram', 'neha'] as const) as[key] = await signIn(sampleEmail(WORKERS[key]), password);
  as.sana = await signIn(sampleEmail(SELLER), password);

  const today = dayIn(new Date());
  const ago = (days: number) => daysBefore(today, days);
  const ahead = (days: number) => daysBefore(today, -days);

  // Companies come before the ones that are part of them.
  const company = {} as Record<CompanyKey, string>;
  for (const c of COMPANIES) {
    const { key, domain, owner, ...rest } = c;
    const parent = 'parent' in c ? company[c.parent] : undefined;
    const made = await call<{ id: string }>(as[owner], 'POST', '/companies', { ...rest, website: `https://www.${domain}`, domains: [domain], ownerId: ids[owner], ...(parent && { parent }) });
    company[key] = made.id;
  }
  const contact = {} as Record<ContactKey, string>;
  for (const c of CONTACTS) {
    const { key, company: at, ...rest } = c;
    const domain = COMPANIES.find((x) => x.key === at)!.domain;
    const made = await call<{ id: string }>(as.asha, 'POST', '/contacts', { ...rest, email: `${c.name.toLowerCase().replace(' ', '.')}@${domain}`, company: company[at] });
    contact[key] = made.id;
  }

  // Deals in every stage. A workspace may have renamed its stages, so they're taken by kind and order.
  const { stages } = await call<{ stages: { id: string; kind: string }[] }>(as.asha, 'GET', '/deal-stages');
  const open = stages.filter((s) => s.kind === 'open');
  const stage = (at: number | 'won' | 'lost') => (typeof at === 'number' ? open[Math.min(at, open.length - 1)] : stages.find((s) => s.kind === at)!).id;
  const deal = async (owner: string, title: string, at: CompanyKey, who: ContactKey, value: number | null, where: number | 'won' | 'lost', close: string, more: Record<string, unknown> = {}) => {
    const made = await call<{ number: string }>(as[owner], 'POST', '/deals', { title, company: company[at], contactId: contact[who], value, stageId: stage(0), expectedClose: close, ownerId: ids[owner], ...more });
    // Moved on like a real one, so its history shows the step.
    if (where !== 0) await call(as[owner], 'PATCH', `/deals/${made.number}`, { stageId: stage(where), ...(where === 'lost' && { lostReason: 'Chose a cheaper provider' }) });
    return made.number;
  };
  const northpeak = await deal('sana', 'Managed support for 300 staff', 'northpeak', 'aditya', 4_800_000, 3, ahead(12), { description: 'Three-year contract. Legal is reviewing our terms.' });
  const labs = await deal('sana', 'Lab network upgrade', 'meridianLabs', 'lata', 1_250_000, 2, ahead(25));
  const saffron = await deal('sana', 'Service desk and backups', 'saffron', 'pooja', 640_000, 1, ahead(40));
  const schools = await deal('asha', 'Support for five campuses', 'greenfield', 'samuel', null, 0, ahead(60));
  const stores = await deal('asha', 'Wi-Fi for 12 new stores', 'brightleaf', 'meera', 1_800_000, 2, ago(3));
  await deal('sana', 'Round-the-clock support add-on', 'meridian', 'farah', 960_000, 'won', ago(2));
  await deal('asha', 'Warehouse scanner support', 'kaveri', 'imran', 540_000, 'won', ago(5));
  await deal('asha', 'Renewal of support contract', 'oldtown', 'gita', 420_000, 'lost', ago(10));

  // What's been done, and follow-ups: late, due today and to come.
  const activity = (owner: string, kind: string, title: string, about: Record<string, unknown>, when: { doneOn: string } | { dueDate: string }, notes = '') =>
    call(as[owner], 'POST', '/activities', { kind, title, notes, ownerId: ids[owner], ...about, ...when });
  await activity('sana', 'meeting', 'First meeting with their technology team', { deal: northpeak, contactId: contact.aditya }, { doneOn: ago(9) }, 'They want one number to call and a monthly report. The current contract ends in March.');
  await activity('sana', 'email', 'Sent the proposal', { deal: northpeak, contactId: contact.aditya }, { doneOn: ago(4) });
  await activity('sana', 'call', 'Ask about the contract review', { deal: northpeak, contactId: contact.aditya }, { dueDate: today });
  await activity('sana', 'task', 'Price the switches for the lab', { deal: labs }, { dueDate: ago(2) });
  await activity('sana', 'meeting', 'Demo of the service desk', { deal: saffron, contactId: contact.pooja }, { dueDate: ahead(4) });
  await activity('asha', 'call', 'Find out how many staff each campus has', { deal: schools, contactId: contact.samuel }, { dueDate: ahead(2) });
  await activity('asha', 'call', 'Went through the store opening dates', { deal: stores, contactId: contact.meera }, { doneOn: ago(6) }, 'Four stores open before April; the rest by June.');
  await activity('asha', 'task', 'Send the revised quote', { deal: stores }, { dueDate: ago(1) });
  await activity('asha', 'meeting', 'Quarterly review', { company: company.kaveri, contactId: contact.imran }, { dueDate: ahead(9) });
  await activity('sana', 'note', 'Front desk outages go straight to a call', { company: company.meridian, contactId: contact.farah }, { doneOn: ago(14) });

  // What the desk does for them: tickets, time and assets.
  const categories = await call<{ id: string; name: string }[]>(as.asha, 'GET', '/categories');
  const category = (name: string) => categories.find((c) => c.name === name)?.id ?? categories[0].id;
  const ticket = async (at: CompanyKey, who: ContactKey, agent: string, title: string, description: string, priority: string, cat: string) => {
    const { number } = await call<{ number: string }>(as.asha, 'POST', '/tickets', { type: 'incident', title, description, priority, categoryId: category(cat), company: company[at], contactId: contact[who] });
    await call(as[agent], 'PATCH', `/tickets/${number}`, { assigneeId: ids[agent] });
    await call(as[agent], 'POST', `/tickets/${number}/transitions`, { to: 'in_progress' });
    return number;
  };
  const time = (ref: string, agent: string, minutes: number, daysAgo: number, note: string, billable = true) => call(as[agent], 'POST', `/time/records/${ref}`, { minutes, workDate: ago(daysAgo), note, billable });

  const tills = await ticket('brightleaf', 'dev', 'neha', 'Tills offline at the MG Road store', 'All four tills lost their connection at opening time.', 'P1', 'Network');
  await time(tills, 'neha', 95, 1, 'Replaced the failed switch and tested each till');
  await call(as.neha, 'POST', `/tickets/${tills}/transitions`, { to: 'resolved', note: 'Replaced the failed switch; all four tills are back.' });

  const desk = await ticket('meridian', 'thomas', 'asha', 'Front desk PCs slow to sign in', 'Signing in takes about five minutes at the main hospital’s front desk.', 'P2', 'Access & Accounts');
  await time(desk, 'asha', 60, 0, 'Checked the sign-in logs');
  await time(desk, 'rahul', 30, 0, 'Call with Thomas', false);

  const scanners = await ticket('kaveri', 'imran', 'vikram', 'Handheld scanners drop Wi-Fi in bay 3', 'Scanners lose their connection at the far end of bay 3.', 'P3', 'Hardware');
  await time(scanners, 'vikram', 150, 2, 'Site visit and signal survey');

  const invoices = await ticket('kaveri', 'nisha', 'vikram', 'Invoice printer prints blank pages', 'Every second page comes out blank.', 'P4', 'Hardware');
  await time(invoices, 'vikram', 40, 3, 'Cleaned and reset the printer');

  const classes = await call<{ id: string; name: string }[]>(as.asha, 'GET', '/asset-classes');
  const classId = (name: string) => (classes.find((c) => c.name === name) ?? classes[0]).id;
  const asset = (name: string, type: string, at: CompanyKey, location: string) => call(as.asha, 'POST', '/assets', { name, classId: classId(type), company: company[at], location, status: 'in_use' });
  await asset('Store switch, MG Road', 'Network device', 'brightleaf', 'MG Road store, back office');
  await asset('Patient records server', 'Server', 'meridian', 'Main hospital, server room');
  await asset('Bay 3 access point', 'Network device', 'kaveri', 'Kochi warehouse, bay 3');
  await asset('Lab results application', 'Application', 'meridianLabs', 'Hosted');

  console.log(`Loaded ${COMPANIES.length} companies, ${CONTACTS.length} contacts, 8 deals, 10 activities, 4 tickets and 4 assets.`);
  console.log(`${SELLER} (${sampleEmail(SELLER)}, sales) signs in with SAMPLE_PASSWORD, like the other sample people.`);
  await portal(as.asha, as.neha, ids.neha, password);
}

/** Lets one contact in to the customer portal, with two tickets of theirs: the desk's own about them don't show there. */
async function portal(admin: Cookie, agent: Cookie, agentId: string, password: string) {
  const { items } = await call<{ items: { id: string; email: string }[] }>(admin, 'GET', `/contacts?q=${encodeURIComponent(PORTAL.email)}`);
  const found = items.find((c) => c.email === PORTAL.email);
  if (!found) return console.log(`${PORTAL.name} isn’t among the contacts any more, so nobody was let in to the customer portal.`);
  // An account without access means someone ended it: that's left as it is.
  const { account } = await call<{ account: object | null }>(admin, 'GET', `/contacts/${found.id}`);
  if (account) return console.log(`${PORTAL.name} already has an account for the customer portal, so it was left alone.`);

  const { temporaryPassword } = await call<{ temporaryPassword: string }>(admin, 'PUT', `/contacts/${found.id}/portal`, { companyTickets: true });
  await call(await signIn(PORTAL.email, temporaryPassword), 'POST', '/me/password', { currentPassword: temporaryPassword, newPassword: password });
  const customer = await signIn(PORTAL.email, password);

  const raise = (title: string, description: string) => call<{ number: string }>(customer, 'POST', '/tickets', { type: 'incident', title, description });
  const say = (who: Cookie, ref: string, body: string, internal = false) => call(who, 'POST', `/tickets/${ref}/comments`, { body, internal });
  const { number } = await raise('Card payments fail at the Indiranagar store', 'Cards are declined at two of the three tills since this morning. Cash works.');
  await call(agent, 'PATCH', `/tickets/${number}`, { assigneeId: agentId });
  await call(agent, 'POST', `/tickets/${number}/transitions`, { to: 'in_progress' });
  await say(agent, number, 'Thanks, Meera. Do the two tills show an error code when a card is declined?');
  await say(customer, number, 'Yes, both show “E-41, no connection”.');
  await say(agent, number, 'Same switch model as the MG Road store. Check the spare before promising a visit.', true);
  await raise('Two new starters need email accounts', 'They join the head office on Monday. I can send their names.');
  await call(customer, 'POST', '/crm-portal/requests', { about: 'sales', title: 'Tablets for the new store', message: 'About eight, by the end of next month.' });
  await call(admin, 'POST', '/activities', { kind: 'meeting', title: 'Review of the year', notes: 'Bring the renewal figures.', contactId: found.id, shared: true, customerNote: 'At your head office. We’ll bring last year’s ticket figures.', dueDate: daysBefore(dayIn(new Date()), -6) });
  console.log(`${PORTAL.name} (${PORTAL.email}) signs in to the customer portal with SAMPLE_PASSWORD, and has 2 tickets, a meeting and a request there.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
