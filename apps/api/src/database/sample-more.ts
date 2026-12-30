// Fills the pages the other sample scripts leave empty: problems, changes, service status, subtasks,
// linked assets, quotes and invoices, rules, reports, and the rest of HR. Run it after sample-data.ts,
// sample-crm.ts and sample-hr.ts; what belongs to a module that isn't loaded is left out. Each part is
// added once, so it can be run again.
//
//   pnpm db:samples:more                                   (dev, against the API on :3000)
//   inside the pilot's api container: node dist/database/sample-more.js
//
// Everything here is invented, pay and tax rates included. The webhook is switched off, so nothing is
// sent outside, and invoices are numbered DEMO-… so real ones can start their own series at 1.
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { dayIn, daysBefore } from '../crm/days.js';
import { call, sampleEmail, signIn, type Cookie } from './sample-client.js';
import * as schema from './schema.js';
import { employees, users } from './schema.js';

const NAMES = { asha: 'Asha Rao', rahul: 'Rahul Menon', vikram: 'Vikram Shah', neha: 'Neha Iyer', priya: 'Priya Nair', arjun: 'Arjun Mehta', kavya: 'Kavya Pillai', rohan: 'Rohan Das', sana: 'Sana Kapoor', hr: 'Kavya Nair' } as const;
type Key = keyof typeof NAMES;
/** Only in the workspace when the sample customers, or employees, are. */
const LATER: Key[] = ['sana', 'hr'];

const ids = {} as Record<Key, string>;
const as = {} as Record<Key, Cookie>;
interface Ref {
  id: string;
  number: string;
}

const today = dayIn(new Date());
const day = (offset: number) => daysBefore(today, -offset);
/** Half past nine in the morning, some days from now, and so many hours after. */
const at = (offset: number, hours = 0) => new Date(Date.parse(`${day(offset)}T04:00:00Z`) + hours * 3_600_000).toISOString();
/** The first of a month, so many from this one. */
const month = (offset: number) => {
  const [year, m] = today.split('-').map(Number);
  return new Date(Date.UTC(year, m - 1 + offset, 1)).toISOString().slice(0, 7);
};
const isWeekday = (d: string) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());

const get = <T = any>(who: Key, path: string) => call<T>(as[who], 'GET', path);
const post = <T = Ref>(who: Key, path: string, body: unknown = {}) => call<T>(as[who], 'POST', path, body);
const patch = (who: Key, path: string, body: unknown) => call(as[who], 'PATCH', path, body);
const put = (who: Key, path: string, body: unknown) => call(as[who], 'PUT', path, body);

/** One part: skipped when the list it goes in already shows its first record. */
async function part(label: string, who: Key, path: string, first: string, add: () => Promise<unknown>) {
  if (JSON.stringify(await get(who, path)).includes(first)) return console.log(`  ${label}: here already`);
  try {
    await add();
  } catch (error) {
    throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  console.log(`  ${label}: added`);
}

const incident = async (who: Key, title: string, description: string, priority: string, categoryId: string) =>
  (await post(who, '/tickets', { type: 'incident', title, description, priority, categoryId })).number;

async function desk() {
  const groups = await get<{ id: string; name: string }[]>('asha', '/groups');
  const group = (name: string) => (groups.find((g) => g.name === name) ?? groups[0]).id;
  const categories = await get<{ id: string; name: string }[]>('asha', '/categories');
  const category = (name: string) => (categories.find((c) => c.name === name) ?? categories[0]).id;
  const network = group('Network Team');
  const apps = group('Application Support');
  const desktop = group('Desktop Support');

  await part('Assets', 'asha', '/assets?q=LAP-ARJUN', 'LAP-ARJUN', async () => {
    const classes = await get<{ id: string; name: string }[]>('asha', '/asset-classes');
    const asset = (tag: string, name: string, type: string, more: object) => post('asha', '/assets', { tag, name, classId: (classes.find((c) => c.name === type) ?? classes[0]).id, status: 'in_use', ...more });
    await asset('LAP-ARJUN', 'Arjun’s laptop', 'Laptop', { serial: 'SMPL-1001', ownerId: ids.arjun, supportGroupId: desktop, location: 'Bengaluru, floor 2' });
    await asset('LAP-KAVYA', 'Kavya’s laptop', 'Laptop', { serial: 'SMPL-1002', ownerId: ids.kavya, supportGroupId: desktop, location: 'Bengaluru, floor 3' });
    await asset('LAP-SPARE-1', 'Spare laptop', 'Laptop', { serial: 'SMPL-1003', status: 'in_stock', supportGroupId: desktop, location: 'IT store' });
    await asset('LAP-OLD-7', 'Laptop with a broken hinge', 'Laptop', { serial: 'SMPL-0907', status: 'retired', supportGroupId: desktop, location: 'IT store' });
    await asset('SRV-MAIL-1', 'Mail server', 'Server', { supportGroupId: apps, location: 'Bengaluru server room' });
    await asset('SRV-DB-1', 'Database server', 'Server', { supportGroupId: apps, location: 'Bengaluru server room' });
    await asset('NET-CORE-1', 'Core switch', 'Network device', { supportGroupId: network, location: 'Bengaluru server room' });
    await asset('NET-VPN-1', 'VPN gateway', 'Network device', { supportGroupId: network, location: 'Bengaluru server room' });
    await asset('APP-MAIL', 'Company email', 'Application', { supportGroupId: apps });
    await asset('APP-HRPORTAL', 'HR portal', 'Application', { supportGroupId: apps });
    const relate = (from: string, type: string, to: string) => post('asha', `/assets/${from}/relations`, { type, asset: to });
    await relate('APP-MAIL', 'runs_on', 'SRV-MAIL-1');
    await relate('APP-HRPORTAL', 'runs_on', 'SRV-DB-1');
    await relate('SRV-MAIL-1', 'connects_to', 'NET-CORE-1');
    await relate('SRV-DB-1', 'connects_to', 'NET-CORE-1');
    await relate('NET-VPN-1', 'depends_on', 'NET-CORE-1');
  });

  await part('Tickets, subtasks and time', 'asha', '/tickets?q=New%20starter%20needs', 'New starter needs', async () => {
    const starter = await incident('kavya', 'New starter needs a desk set up', 'Someone joins the data team on Monday and needs a desk, a laptop and accounts.', 'P3', category('Hardware'));
    const task = async (title: string, assignedGroupId: string, who: Key, to: string[]) => {
      const { number } = await post('asha', `/tickets/${starter}/subtasks`, { title, assignedGroupId, assigneeId: ids[who] });
      for (const step of to) await post(who, `/subtasks/${number}/transitions`, { to: step, note: { on_hold: 'Waiting for the start date to be confirmed', complete: 'Ready in the IT store' }[step] });
      return number;
    };
    const laptop = await task('Prepare a laptop', desktop, 'vikram', ['in_progress', 'complete']);
    await task('Create email and sign-in accounts', apps, 'neha', ['in_progress']);
    await task('Set up the network point at the desk', network, 'neha', []);
    await task('Print an access card', desktop, 'vikram', ['in_progress', 'on_hold']);
    await post('vikram', `/time/records/${laptop}`, { minutes: 75, workDate: today, note: 'Installed and updated the laptop' });

    // One outage reported twice, with a third person affected, and work that hangs under it.
    const outage = await incident('arjun', 'Email is very slow this morning', 'Messages take ten minutes to arrive, for the whole floor.', 'P2', category('Email & Collaboration'));
    const again = await incident('rohan', 'Emails arrive late', 'Mail from customers shows up 10 to 15 minutes late.', 'P3', category('Email & Collaboration'));
    await post('asha', `/tickets/${outage}/affected`, { userId: ids.kavya });
    await post('asha', `/tickets/${again}/merge`, { into: outage });
    const child = await incident('kavya', 'Calendar invitations are missing', 'Two invitations from this morning never arrived.', 'P3', category('Email & Collaboration'));
    await post('asha', `/tickets/${outage}/children`, { ticket: child });
    await post('asha', '/assets/SRV-MAIL-1/links', { record: outage });
    await patch('neha', `/tickets/${outage}`, { assigneeId: ids.neha });
    await post('neha', `/tickets/${outage}/transitions`, { to: 'in_progress' });
    const reply = new FormData();
    reply.set('body', 'The queue log from this morning is attached.');
    reply.set('internal', 'true');
    reply.append('files', new Blob(['09:02 312 messages waiting\n09:12 287 messages waiting\n'], { type: 'text/plain' }), 'mail-queue.txt');
    await post('neha', `/tickets/${outage}/comments`, reply);
    await post('neha', `/time/records/${outage}`, { minutes: 50, workDate: today, note: 'Read the mail queue logs' });
    await post('neha', `/time/records/${outage}`, { minutes: 35, workDate: day(-1), note: 'Moved the queue to the faster disk', billable: false });
  });

  await part('Problems', 'asha', '/problems?q=Mail%20queue%20fills', 'Mail queue fills', async () => {
    const found = async (q: string) => (await get<{ items: { number: string }[] }>('asha', `/tickets?q=${encodeURIComponent(q)}`)).items.slice(0, 1).map((t) => t.number);
    const problem = (title: string, description: string, priority: string, assignedGroupId: string, incidents: string[]) => post('asha', '/problems', { title, description, priority, assignedGroupId, incidents });
    const move = (p: Ref, to: string, note?: string) => post('asha', `/problems/${p.number}/transitions`, { to, note });
    const mail = await problem('Mail queue fills up when backups run', 'Email slows down on the mornings after a full backup.', 'P2', apps, await found('Email is very slow'));
    await patch('asha', `/problems/${mail.number}`, { assigneeId: ids.asha });
    await move(mail, 'investigating');
    const vpn = await problem('VPN client 5.2 drops idle connections', 'Every report is from the same client version.', 'P2', network, await found('VPN drops'));
    await move(vpn, 'investigating');
    await patch('asha', `/problems/${vpn.number}`, { rootCause: 'Client 5.2 ignores the keep-alive the gateway sends.' });
    await move(vpn, 'known_error', 'Go back to client 5.1, or switch off power saving on the network card.');
    const excel = await problem('32-bit Office can’t open large workbooks', 'Excel runs out of memory at about 50 MB.', 'P3', desktop, await found('Excel crashes'));
    await move(excel, 'investigating');
    await move(excel, 'resolved', 'New laptops get 64-bit Office, and the old ones were changed over.');
    await problem('Meeting room screens lose the HDMI signal', 'Three rooms in two weeks. Nobody has looked for the cause yet.', 'P4', desktop, []);
  });

  await part('Changes', 'asha', '/changes?q=Upgrade%20the%20VPN', 'Upgrade the VPN', async () => {
    const setup = await get<{ settings?: { boardGroup?: unknown; boardGroupId?: unknown } }>('asha', '/change-setup');
    let board = groups.find((g) => g.name === 'Change Advisory Board')?.id;
    if (!setup.settings?.boardGroup && !setup.settings?.boardGroupId) {
      board ??= (await post('asha', '/groups', { name: 'Change Advisory Board' })).id;
      for (const who of ['asha', 'rahul'] as const) await put('asha', `/groups/${board}/members/${ids[who]}`, {});
      await patch('asha', '/change-setup/settings', { boardGroupId: board, boardApprovals: 1, emergencyGroupId: board, emergencyApprovals: 1 });
    }
    const template = await post('asha', '/change-setup/templates', { name: 'Restart a server', description: 'A planned restart outside office hours.', services: ['Email'], implementationPlan: 'Tell the desk, restart it, and check that it answers.', backoutPlan: 'Start it from the console.', testPlan: 'Send a test message.', assignedGroupId: apps, approved: true });
    await post('asha', '/change-setup/templates', { name: 'Add a firewall rule', services: ['Network'], implementationPlan: 'Add the rule, then save the settings.', backoutPlan: 'Take the rule out again.', assignedGroupId: network });
    await post('asha', '/change-setup/blackouts', { name: 'Year-end close', reason: 'Finance closes the books: only urgent changes.', startsAt: at(40), endsAt: at(44) });

    const change = (title: string, from: number, hours: number, more: object = {}) =>
      post('asha', '/changes', { title, risk: 'medium', impact: 'medium', implementationPlan: 'Follow the runbook, one step at a time.', backoutPlan: 'Put the saved settings back.', testPlan: 'Check it from two machines.', plannedStart: at(from, 12), plannedEnd: at(from, 12 + hours), assignedGroupId: network, assigneeId: ids.rahul, ...more });
    const byApps = { assignedGroupId: apps, assigneeId: ids.asha };
    const move = (c: Ref, to: string, more: object = {}) => post('asha', `/changes/${c.number}/transitions`, { to, ...more });
    const approve = (c: Ref) => post('rahul', `/changes/${c.number}/approvals`, { decision: 'approve', comment: 'Go ahead.' });
    const [vpn] = (await get<{ items: Ref[] }>('asha', '/problems?q=VPN%20client')).items;

    const weak = (await get<{ items: Ref[] }>('asha', '/tickets?q=Wi-Fi%20weak')).items.slice(0, 1);

    const upgrade = await change('Upgrade the VPN gateway', 6, 2, { description: 'The new version keeps idle connections open.', services: ['VPN', 'Network'], links: vpn ? [vpn.number] : [] });
    await move(upgrade, 'assess');
    await move(upgrade, 'authorize');
    const disk = await change('Move the mail queue to a faster disk', 3, 1, { services: ['Email'], ...byApps, risk: 'low' });
    await move(disk, 'assess');
    await move(disk, 'authorize');
    await approve(disk);
    const patching = await change('Install the monthly server updates', 0, 3, { services: ['Email', 'HR portal'], ...byApps });
    for (const to of ['assess', 'authorize']) await move(patching, to);
    await approve(patching);
    await move(patching, 'implement');
    const wifi = await change('Replace the access points on floor 4', -5, 4, { services: ['Wi-Fi'], links: weak.map((t) => t.number) });
    for (const to of ['assess', 'authorize']) await move(wifi, to);
    await approve(wifi);
    await move(wifi, 'implement');
    await move(wifi, 'review', { note: 'All six are in and online.' });
    await move(wifi, 'closed', { note: 'Went to plan. Order spare brackets next time.', outcome: 'successful' });
    const restart = await post('asha', '/changes', { type: 'standard', templateId: template.id, title: 'Restart the mail server', plannedStart: at(9, 13), plannedEnd: at(9, 14) });
    await move(restart, 'assess');
    await move(restart, 'scheduled');
    await change('Move the HR portal to the new database', 20, 5, { risk: 'high', impact: 'high', services: ['HR portal'], ...byApps });
  });

  await part('Service status', 'asha', '/status/services', 'Video meetings', async () => {
    const services = await get<{ id: string; name: string }[]>('asha', '/status/services');
    const service = async (name: string, description: string, position: number, visibility = 'internal') => services.find((s) => s.name === name)?.id ?? (await post('asha', '/status/services', { name, description, position, visibility })).id;
    const email = await service('Email', 'Mail and calendars', 1);
    const vpn = await service('VPN', 'Working from outside the office', 2);
    await service('HR portal', 'Leave, payslips and your record', 3);
    const wifi = await service('Wi-Fi', 'Every office', 4);
    await service('Video meetings', 'Calls and meeting rooms', 5);
    await service('Customer support line', 'Phone and portal', 6, 'customers');
    const past = await post('asha', '/status/notices', { title: 'Wi-Fi down on floor 4', message: 'We are replacing the access points.', startedAt: at(-1, 2), services: [{ serviceId: wifi, status: 'major_outage' }] });
    await post('asha', `/status/notices/${past.id}/updates`, { message: 'All six access points are online again.', services: [{ serviceId: wifi, status: 'operational' }], resolve: true });
    const [slow] = (await get<{ items: Ref[] }>('asha', '/tickets?q=Email%20is%20very%20slow')).items;
    const open = await post('asha', '/status/notices', { incident: slow.number, title: 'Email is slower than usual', message: 'Messages can take ten minutes to arrive. We know why and are fixing it.', services: [{ serviceId: email, status: 'degraded' }] });
    await post('asha', `/status/notices/${open.id}/updates`, { message: 'The queue is getting shorter. Next news within the hour.' });
    await post('rohan', `/status/notices/${open.id}/affects-me`);
    await put('arjun', `/status/services/${email}/subscription`, {});
    await put('kavya', `/status/services/${vpn}/subscription`, {});
  });

  await part('Rules and webhook', 'asha', '/notification-rules', 'Urgent incident', async () => {
    const tell = (over: object) => ({ people: [], userIds: [], groupIds: [], roles: [], ...over });
    await post('asha', '/notification-rules', { name: 'Urgent incident', table: 'incidents', conditions: 'priority=P1', recipients: tell({ people: ['group_manager'] }), subject: '{{number}} is urgent: {{title}}', message: 'It is {{status}}.', byEmail: false, tellExisting: true });
    await post('asha', '/notification-rules', { name: 'Laptop retired', table: 'assets', conditions: 'status=retired', recipients: tell({ userIds: [ids.asha] }), subject: '{{number}} was retired', message: 'Take {{title}} off the insurance list.', byEmail: false, tellExisting: true });
    await post('asha', '/webhooks', { name: 'Example: team chat', url: 'https://hooks.example.com/flowdesk', tables: ['incidents'], events: ['created'], active: false });
  });

  await part('Reports', 'asha', '/saved-reports', 'Open incidents by priority', async () => {
    const report = (who: Key, name: string, definition: object, more: object = {}) => post(who, '/saved-reports', { name, definition, shared: true, ...more });
    await report('asha', 'Open incidents by priority', { table: 'incidents', kind: 'summary', conditions: 'status!=closed', groupBy: 'priority' });
    await report('asha', 'Incidents by month', { table: 'incidents', kind: 'summary', groupBy: 'created_at', period: 'month' });
    await report('rahul', 'Urgent incidents', { table: 'incidents', kind: 'list', conditions: 'priority=P1', columns: ['number', 'title', 'priority', 'status'], sort: { key: 'number', dir: 'desc' } });
    await report('asha', 'Assets by status', { table: 'assets', kind: 'summary', groupBy: 'status' });
  });

  await part('Menu section', 'asha', '/menu-sections/all', 'Quick links', () =>
    post('asha', '/menu-sections', { name: 'Quick links', topics: [{ label: 'Help articles', address: '/kb' }, { label: 'Service status', address: '/status' }, { label: 'Change calendar', address: '/changes/calendar' }] }),
  );

  await part('Added fields', 'asha', '/tables', 'Floor', async () => {
    await post('asha', '/tables/incidents/fields', { label: 'Floor', type: 'text', help: 'Where in the office it happens' });
    await post('asha', '/tables/assets/fields', { label: 'Warranty ends', type: 'date' });
  });

  await part('Assistant topics', 'asha', '/topics', 'Printer trouble', async () => {
    const topic = (name: string, description: string, keywords: string[], enabled: boolean, blocks: [type: string, data: object][]) =>
      post('asha', '/topics', {
        name, description, keywords, enabled,
        flow: {
          nodes: blocks.map(([type, data], i) => ({ id: `n${i}`, type, data, position: { x: 240, y: i * 140 } })),
          edges: blocks.slice(1).map((_, i) => ({ id: `e${i}`, source: `n${i}`, target: `n${i + 1}` })),
        },
      });
    await topic('Printer trouble', 'Reports a printer that doesn’t work.', ['printer', 'printing'], true, [
      ['start', {}],
      ['message', { text: 'First switch the printer off and on again: that clears most jams.' }],
      ['ask', { question: 'Still stuck? Which printer is it, and what does it show?', variable: 'printer' }],
      ['create_incident', { title: 'Printer trouble', description: '{printer}', priority: 'P4' }],
      ['end', { text: 'Thanks. I raised {ticket} for you.' }],
    ]);
    await topic('Working from home', 'Finds articles about the VPN.', ['vpn', 'home'], true, [
      ['start', {}],
      ['search_articles', { query: 'VPN' }],
      ['end', { text: 'If these don’t help, report an incident under Network.' }],
    ]);
  });

  await part('Import', 'asha', '/imports', 'sample-groups.csv', () =>
    post('asha', '/import/groups', { format: 'csv', filename: 'sample-groups.csv', dryRun: false, content: 'name,description\nFacilities,Desks and doors and meeting rooms' }),
  );
}

async function sales() {
  await part('Quotes and invoices', 'asha', '/billing/quotes', 'Wi-Fi for 12 new stores', async () => {
    const settings = await get<{ name: string; address: string; gstin: string }>('asha', '/billing/settings');
    // Left alone once someone has filled it in: these would then be numbered in the real series.
    if ((settings.address || settings.gstin) && settings.name !== 'FlowDesk Demo Company') return console.log('  Quotes and invoices: the seller is filled in already, so none were made');
    await patch('asha', '/billing/settings', { name: 'FlowDesk Demo Company', address: '1 Sample Street, Bengaluru 560001', email: 'billing@flowdesk.example', bank: 'Sample Bank, account 000000000000', quoteTerms: 'Prices hold for 30 days.', invoiceTerms: 'Please pay within 15 days.', validDays: 30, dueDays: 15, prefix: 'DEMO' });
    const { items } = await get<{ items: { number: string; name: string }[] }>('asha', '/companies?pageSize=100');
    const people = (await get<{ items: { id: string; name: string; email: string; company: { number: string } | null }[] }>('asha', '/contacts?pageSize=100')).items;
    const draft = async (kind: 'quotes' | 'invoices', title: string, company: string, lines: [description: string, quantity: string, unit: string, price: string, discount?: string][]) => {
      const to = items.find((c) => c.name === company);
      if (!to) throw new Error(`${company} isn’t among the companies: load the sample customers first`);
      const { address } = await get<{ address: string }>('asha', `/companies/${to.number}`);
      const contact = people.find((p) => p.company?.number === to.number);
      const made = await post('asha', `/billing/${kind}`, { title, company: to.number, contactId: contact?.id ?? null });
      await patch('asha', `/billing/${kind}/${made.id}`, {
        customer: { name: to.name, address, gstin: '', state: '29', attention: contact?.name ?? '', email: contact?.email ?? '' },
        lines: lines.map(([description, quantity, unit, price, discount = '0']) => ({ description, code: '998313', quantity, unit, price, discount, taxRate: '18' })),
      });
      return made.id;
    };
    const status = (id: string, to: string) => post('asha', `/billing/quotes/${id}/status`, { status: to });
    const pay = (id: string, amount: string, method: string, reference: string) => post('asha', `/billing/invoices/${id}/payments`, { amount, paidOn: today, method, reference });

    const wifi = await draft('quotes', 'Wi-Fi for 12 new stores', 'Brightleaf Retail', [['Access point, fitted', '48', 'each', '18500', '5'], ['Site survey', '12', 'store', '6000']]);
    await status(wifi, 'sent');
    const scanners = await draft('quotes', 'Warehouse scanner support', 'Kaveri Logistics', [['Yearly support, 60 scanners', '1', 'year', '540000']]);
    await status(scanners, 'sent');
    await status(scanners, 'accepted');
    const first = await post('asha', `/billing/quotes/${scanners}/invoice`);
    const declined = await draft('quotes', 'Backups for the studio', 'Saffron Studios', [['Managed backups', '12', 'month', '9500']]);
    await status(declined, 'sent');
    await status(declined, 'declined');
    await draft('quotes', 'Lab network upgrade', 'Meridian Diagnostics', [['Network switch, fitted', '10', 'each', '85000'], ['Cabling', '2', 'floor', '60000']]);

    await post('asha', `/billing/invoices/${first.id}/issue`);
    await pay(first.id, '300000', 'bank', 'SAMPLE-0001');
    const paid = await draft('invoices', 'Round-the-clock support, first quarter', 'Meridian Hospitals', [['Support, day and night', '3', 'month', '80000']]);
    await post('asha', `/billing/invoices/${paid}/issue`);
    await pay(paid, '283200', 'bank', 'SAMPLE-0002');
    const waiting = await draft('invoices', 'Store visits in the last month', 'Brightleaf Retail', [['Visit by an engineer', '6', 'visit', '4500', '10']]);
    await post('asha', `/billing/invoices/${waiting}/issue`);
    await draft('invoices', 'Printer repair', 'Kaveri Logistics', [['Repair and parts', '1', 'job', '7200']]);
  });
}

/** What the sample customer asks in their portal, for whoever looks after them to answer. */
async function customer(password: string) {
  await part('Customer requests', 'asha', '/activities?asked=true&pageSize=100', 'Can we see the ticket history', async () => {
    const cookie = await signIn('meera.krishnan@brightleaf.example', password);
    const ask = (about: string, title: string, message: string) => call(cookie, 'POST', '/crm-portal/requests', { about, title, message });
    await ask('question', 'Can we see the ticket history of every store?', 'Our auditors ask for the last six months.');
    await ask('meeting', 'Meet about the store openings', 'Any morning next week suits us.');
  });
}

async function people() {
  const staff = (await get<{ items: { number: string; name: string }[] }>('hr', '/hr/employees?pageSize=100')).items;
  const emp = (name: string) => {
    const found = staff.find((e) => e.name === name);
    if (!found) throw new Error(`${name} isn’t among the employees: load them first, with pnpm db:samples:hr`);
    return found.number;
  };
  const paid = staff.filter((e) => e.name !== NAMES.hr && !['Arun Pillai', 'Dinesh Kulkarni'].includes(e.name));

  await part('More leave', 'hr', '/hr/leave?state=declined', 'Two people are away', async () => {
    const types = await get<{ id: string; name: string }[]>('hr', '/hr/leave/types');
    const typeId = (name: string) => types.find((t) => t.name.startsWith(name))!.id;
    const monday = Array.from({ length: 7 }, (_, i) => day(26 + i)).find((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1)!;
    const after = (n: number) => daysBefore(monday, -n);
    const ask = (who: Key, type: string, from: string, to: string, reason: string, more: object = {}) => post(who, '/hr/leave', { typeId: typeId(type), fromDay: from, toDay: to, reason, ...more });
    const no = await ask('neha', 'Earned', after(0), after(2), 'A short trip');
    await post('rahul', `/hr/leave/${no.id}/decide`, { decision: 'decline', note: 'Two people are away that week. Could you take the week after?' });
    const dropped = await ask('vikram', 'Casual', after(9), after(9), 'Moving a sofa');
    await post('vikram', `/hr/leave/${dropped.id}/cancel`);
    await ask('neha', 'Earned', after(7), after(9), 'A short trip, a week later');
    await ask('rohan', 'Casual', after(4), after(4), 'A family function', { halfEnd: true });
    // HR's own entries are approved as they're made: leave in this month, for the calendar.
    const [soon, next] = Array.from({ length: 9 }, (_, i) => day(i + 1)).filter(isWeekday);
    await ask('hr', 'Sick', soon, next, '', { employee: emp('Maya Joshi') });
  });

  await part('Attendance', 'hr', '/hr/settings', `"attendanceSince":"20`, async () => {
    const since = Array.from({ length: 20 }, (_, i) => day(-20 + i)).filter(isWeekday);
    await patch('hr', '/hr/settings', { attendanceSince: since[0], selfCheckIn: true, graceMinutes: 15 });
    // Mostly on time, with a late morning, a short day and a missed day here and there.
    const lines = since.flatMap((d, i) => paid.flatMap((e, j) => ((i * 5 + j) % 17 === 0 ? [] : [`${e.number},${d},${(i + j * 3) % 11 === 0 ? '10:05' : `09:0${(i + j) % 9}`},${(i * 2 + j) % 13 === 0 ? '13:10' : '18:1' + ((i + j) % 9)}`])));
    const done = await post<{ ok: boolean; problems: { message: string }[] }>('hr', '/hr/attendance/import', { csv: ['employee,day,in,out', ...lines].join('\n') });
    if (!done.ok) throw new Error(done.problems[0].message);
    const [, , third, fourth] = since;
    const ask = (who: Key, d: string, reason: string) => post<{ corrections: Ref[] }>(who, '/hr/attendance/corrections', { day: d, checkIn: '09:00', checkOut: '18:00', reason });
    const { corrections } = await ask('vikram', third, 'I was at the Pune office and could not check in');
    await post('rahul', `/hr/attendance/corrections/${corrections[0].id}/decide`, { decision: 'approve' });
    await ask('neha', fourth, 'I forgot to check out');
  });

  await part('Goals and reviews', 'hr', '/hr/reviews/cycles', 'Half-year review', async () => {
    const [ten] = await get<Ref[]>('neha', `/hr/employees/${emp(NAMES.neha)}/goals`);
    if (ten) await patch('neha', `/hr/goals/${ten.id}`, { progress: 40 });
    await post('vikram', `/hr/employees/${emp(NAMES.vikram)}/goals`, { title: 'Document the office network', dueOn: day(45) });
    await post('rahul', `/hr/employees/${emp(NAMES.rahul)}/goals`, { title: 'Answer urgent incidents within 15 minutes', detail: 'Nine times out of ten, over a quarter.', dueOn: day(80) });
    const cycles = await post<Ref[]>('hr', '/hr/reviews/cycles', { name: 'Half-year review', fromDay: day(-180), toDay: day(-1), selfDue: day(14), managerDue: day(28), selfQuestions: ['What went well?', 'What would you like to learn next?'], managerQuestions: ['What did they do well?', 'What should they work on?'], ratings: ['Growing', 'On track', 'Exceptional'] });
    if (!cycles.length) throw new Error('No round was made');
    const review = async (who: Key) => (await get<{ mine?: Ref[] } | Ref[]>(who, `/hr/employees/${emp(NAMES[who])}/reviews`) as Ref[])[0].id;
    const neha = await review('neha');
    await put('neha', `/hr/reviews/${neha}/self`, { answers: ['I closed most of the network tickets on the day they came in.', 'How to run a change from start to finish.'], done: true });
    await put('rahul', `/hr/reviews/${neha}/manager`, { answers: ['Clear, calm answers. People ask for Neha by name.', 'Write down fixes as articles, so others can use them.'], rating: 'On track', done: true });
    await put('vikram', `/hr/reviews/${await review('vikram')}/self`, { answers: ['The Pune switches are half done.', ''], done: false });
  });

  await part('Hiring', 'hr', '/hr/openings', 'Network Engineer', async () => {
    const opening = async (body: object) => (await post('hr', '/hr/openings', body)).id;
    const engineer = await opening({ title: 'Network Engineer', location: 'Pune', hiringManager: emp(NAMES.rahul), description: 'Looks after the switches, the Wi-Fi and the VPN.', positions: 1 });
    const seller = await opening({ title: 'Sales Executive', location: 'Mumbai', description: 'Finds new customers in the west.', positions: 2 });
    const paused = await opening({ title: 'Office Assistant', location: 'Kochi' });
    await patch('hr', `/hr/openings/${paused}`, { state: 'paused' });
    const candidate = async (at: string, name: string, source: string) => {
      const form = new FormData();
      for (const [key, value] of Object.entries({ name, email: sampleEmail(name), source })) form.set(key, value);
      return (await post('hr', `/hr/openings/${at}/candidates`, form)).id;
    };
    const stage = (id: string, to: string, note = '') => post('hr', `/hr/candidates/${id}/stage`, { stage: to, note });
    await candidate(engineer, 'Divya Raman', 'Careers page');
    await stage(await candidate(engineer, 'Nikhil Shetty', 'Job site'), 'screening', 'Call on Thursday.');
    await stage(await candidate(engineer, 'Omar Siddiqui', 'Job site'), 'rejected', 'Looking for a role abroad.');
    const chosen = await candidate(engineer, 'Lekha Suresh', 'Knows someone here');
    await stage(chosen, 'interview');
    await post('hr', `/hr/candidates/${chosen}/notes`, { text: 'Can start in a month.' });
    await put('hr', `/hr/candidates/${chosen}/offer`, { pay: '₹9,00,000 a year', startOn: day(35), terms: 'Six months’ probation.' });
    await candidate(seller, 'Yash Malhotra', 'Careers page');
    await stage(await candidate(seller, 'Zoya Khan', 'Job fair'), 'screening');
  });

  await part('Joining checklist', 'hr', '/hr/checklists', '"name"', async () => {
    const groups = await get<{ id: string; name: string }[]>('hr', '/hr/groups');
    await post('hr', '/hr/checklists/starter', { groupId: (groups.find((g) => g.name === 'Desktop Support') ?? groups[0]).id });
    const templates = await get<{ id: string; kind: string }[]>('hr', '/hr/checklists');
    await post('hr', `/hr/employees/${emp('Arun Pillai')}/checklists`, { templateId: templates.find((t) => t.kind === 'joining')!.id });
    const tasks = await get<{ id: string }[]>('hr', '/hr/tasks');
    if (tasks[0]) await patch('hr', `/hr/tasks/${tasks[0].id}`, { done: true });
  });

  await part('Documents', 'hr', `/hr/employees/${emp(NAMES.neha)}/documents`, 'Sample contract', async () => {
    const page = 'BT /F1 18 Tf 72 720 Td (A made-up document, to try FlowDesk with.) Tj ET';
    const pdf = `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length ${page.length}>>stream\n${page}\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`;
    const add = (who: string, kind: string, name: string, shared: boolean, expiresOn = '') => {
      const form = new FormData();
      for (const [key, value] of Object.entries({ kind, name, shared: String(shared), expiresOn })) form.set(key, value);
      form.set('file', new Blob([pdf], { type: 'application/pdf' }), 'sample.pdf');
      return post('hr', `/hr/employees/${emp(who)}/documents`, form);
    };
    await add(NAMES.neha, 'contract', 'Sample contract', true);
    await add(NAMES.vikram, 'certificate', 'Sample network certificate', true, day(25));
    await add('Dinesh Kulkarni', 'contract', 'Sample contractor agreement', false, day(60));
  });

  await part('Payroll', 'hr', '/hr/payroll/runs', month(-1), async () => {
    const component = async (name: string, kind: 'earning' | 'deduction', countsForPf = false) =>
      (await post<{ id: string; name: string }[]>('hr', '/hr/payroll/components', { name, kind, prorated: kind === 'earning', taxable: kind === 'earning', countsForPf, countsForEsi: kind === 'earning' })).find((c) => c.name === name)!.id;
    const basic = await component('Basic pay', 'earning', true);
    const rent = await component('House rent allowance', 'earning');
    const special = await component('Special allowance', 'earning');
    const rate = (name: string, data: object) => post('hr', '/hr/payroll/rates', { startsOn: `${month(-12)}-01`, name, data });
    // Round figures, not the law's: enter the real ones before paying anyone.
    await rate('', { kind: 'pf', employeePercent: 10, employerPercent: 10, pensionPercent: 5, wageCeiling: 15000, capped: true, rounding: 'nearest' });
    await rate('Sample state', { kind: 'professional_tax', slabs: [{ from: 0, amount: 0 }, { from: 20000, amount: 200 }] });
    await rate('Sample regime', { kind: 'income_tax', standardDeduction: 50000, slabs: [{ from: 0, percent: 0 }, { from: 500000, percent: 10 }, { from: 1000000, percent: 20 }], rebateUpTo: null, marginalRelief: false, cessPercent: 0, surchargeOver: null });
    for (const [i, e] of paid.entries()) {
      const pay = 30000 + ((i * 7) % 12) * 5000;
      await put('hr', `/hr/employees/${e.number}/salary`, { startsOn: `${month(-1)}-01`, amounts: { [basic]: pay, [rent]: pay * 0.4, [special]: 5000 }, pf: true, esi: false, professionalTax: 'Sample state', taxRegime: 'Sample regime', yearlyDeductions: 0, earlierIncome: 0, earlierTax: 0, monthlyTax: null });
    }
    const last = await post('hr', '/hr/payroll/runs', { month: month(-1) });
    await post('hr', `/hr/payroll/runs/${last.id}/extras`, { employee: emp(NAMES.neha), name: 'Festival bonus', kind: 'earning', amount: 5000 });
    await post('hr', `/hr/payroll/runs/${last.id}/finish`);
    const now = await post('hr', '/hr/payroll/runs', { month: month(0) });
    await post('hr', `/hr/payroll/runs/${now.id}/extras`, { employee: emp(NAMES.vikram), name: 'On-call allowance', kind: 'earning', amount: 3000 });
  });
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const password = process.env.SAMPLE_PASSWORD;
  if (!databaseUrl) throw new Error('Set DATABASE_URL');
  if (!password) throw new Error('Set SAMPLE_PASSWORD, the one the sample people were loaded with');

  let hasStaff = false;
  const db = drizzle({ connection: databaseUrl, schema });
  try {
    for (const [key, name] of Object.entries(NAMES) as [Key, string][]) {
      const row = await db.query.users.findFirst({ where: eq(users.email, sampleEmail(name)) });
      if (row) ids[key] = row.id;
      else if (!LATER.includes(key)) throw new Error(`${name} isn’t here yet: load the sample people first, with pnpm db:samples`);
    }
    if (ids.hr) {
      const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(employees).innerJoin(users, and(eq(users.orgId, employees.orgId), eq(users.id, ids.hr)));
      hasStaff = row.n > 0;
    }
  } finally {
    await db.$client.end();
  }
  for (const key of Object.keys(ids) as Key[]) as[key] = await signIn(sampleEmail(NAMES[key]), password);

  await desk();
  if (ids.sana) {
    await sales();
    await customer(password);
  } else console.log('  No sample customers here, so no quotes or invoices: load them with pnpm db:samples:crm');
  if (hasStaff) await people();
  else console.log('  No sample employees here, so nothing for HR: load them with pnpm db:samples:hr');
  console.log('Done.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
