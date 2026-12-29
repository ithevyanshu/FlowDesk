// Loads made-up employees to try employee records with. Run it after sample-data.ts, whose people
// are linked to theirs. Like that script it goes through the running API; it turns employee records
// on if they're off, naming the sample HR person first, and adds everyone once.
//
//   pnpm db:samples:hr                                     (dev, against the API on :3000)
//   inside the pilot's api container: node dist/database/sample-hr.js
//
// Not for a workspace that will hold real employees: whoever knows SAMPLE_PASSWORD can sign in as the
// sample HR person. Every name, address and number here is invented.
import { PasswordHasher } from '@nestjs/authentication';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { call, sampleEmail, signIn } from './sample-client.js';
import * as schema from './schema.js';
import { users } from './schema.js';

/** Turns the module on, as an admin. */
const ADMIN = 'Asha Rao';
/** Added here: works in HR, and nothing else. */
const HR = 'Kavya Nair';

const HEADER = 'name,work_email,work_phone,job_title,department,location,manager,type,joined_on,probation_ends_on,date_of_birth,home_address,emergency_name,emergency_relation,emergency_phone,bank_holder,bank_name,bank_account,bank_ifsc,pan,uan';
/** Name, job, department, location, manager, type, joined, probation ends, born. */
const PEOPLE: [name: string, job: string, department: string, location: string, manager: string | null, type: string, joined: string, probation: string, born: string][] = [
  ['Leela Varma', 'Managing Director', 'Leadership', 'Bengaluru', null, 'permanent', '2015-04-01', '', '1972-08-14'],
  ['Asha Rao', 'Head of IT', 'Information Technology', 'Bengaluru', 'Leela Varma', 'permanent', '2018-06-11', '', '1983-01-23'],
  ['Rahul Menon', 'Service Desk Lead', 'Information Technology', 'Bengaluru', 'Asha Rao', 'permanent', '2020-02-03', '', '1989-11-05'],
  ['Vikram Shah', 'Network Engineer', 'Information Technology', 'Pune', 'Rahul Menon', 'permanent', '2021-09-20', '', '1992-03-17'],
  ['Neha Iyer', 'Service Desk Analyst', 'Information Technology', 'Bengaluru', 'Rahul Menon', 'permanent', '2022-07-04', '', '1995-06-30'],
  ['Farhan Ali', 'Finance Manager', 'Finance', 'Bengaluru', 'Leela Varma', 'permanent', '2017-01-16', '', '1980-12-02'],
  ['Kavya Nair', 'HR Manager', 'People', 'Bengaluru', 'Leela Varma', 'permanent', '2019-05-13', '', '1986-09-09'],
  ['Rohan Das', 'HR Executive', 'People', 'Kochi', 'Kavya Nair', 'permanent', '2026-08-17', '2027-02-17', '1998-04-21'],
  ['Sana Kapoor', 'Account Manager', 'Sales', 'Mumbai', 'Joseph Mathew', 'permanent', '2023-03-06', '', '1991-07-12'],
  ['Joseph Mathew', 'Head of Sales', 'Sales', 'Mumbai', 'Leela Varma', 'permanent', '2018-10-22', '', '1981-05-28'],
  ['Tara Sen', 'Sales Executive', 'Sales', 'Kolkata', 'Joseph Mathew', 'fixed_term', '2026-01-05', '', '1997-02-08'],
  ['Arun Pillai', 'IT Intern', 'Information Technology', 'Bengaluru', 'Rahul Menon', 'intern', '2026-10-01', '', '2004-10-19'],
  ['Maya Joshi', 'Office Administrator', 'Operations', 'Pune', 'Leela Varma', 'permanent', '2021-11-08', '', '1988-08-25'],
  ['Dinesh Kulkarni', 'Facilities Contractor', 'Operations', 'Pune', 'Maya Joshi', 'contractor', '2025-06-02', '', '1979-03-03'],
];

/** Shaped like the real thing, so forms and checks accept it, and nobody's. */
const row = ([name, job, department, location, manager, type, joined, probation, born]: (typeof PEOPLE)[number], i: number) => {
  const n = String(i + 1).padStart(2, '0');
  return [
    name, sampleEmail(name), `+91 00000 002${n}`, job, department, location, manager ? sampleEmail(manager) : '', type, joined, probation, born,
    `${i + 1} Sample Street ${location}`, `Contact ${n}`, 'Family', `+91 00000 003${n}`, name, 'Sample Bank', `0000000000${n}`, `SMPL00000${n}`, `AAAAA00${n}A`, `0000000000${n}`,
  ].join(',');
};

const plus = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
/** The first such weekday from `days` on, so sample leave starts on a working day. */
const weekday = (days: number, day: number) => {
  let n = days;
  while (new Date(`${plus(n)}T00:00:00Z`).getUTCDay() !== day) n++;
  return n;
};

/** Leave types, a holiday, and leave taken, asked for and approved. */
async function addLeave(hr: string, password: string) {
  const types = await call<{ id: string; name: string }[]>(hr, 'POST', '/hr/leave/types/starter', {});
  const typeId = (name: string) => types.find((t) => t.name === name)!.id;
  const [calendar] = await call<{ id: string }[]>(hr, 'GET', '/hr/calendars');
  const monday = weekday(5, 1);
  await call(hr, 'PUT', `/hr/calendars/${calendar.id}/holidays/${plus(monday + 1)}`, { name: 'Sample holiday' });
  // Not her own: someone else in HR sets that.
  for (const [name] of PEOPLE.filter(([who, , , , , type]) => type === 'permanent' && who !== HR)) await call(hr, 'POST', `/hr/employees/${await number(hr, name)}/leave`, { typeId: typeId('Earned leave'), days: 6, reason: 'Balance before FlowDesk' });
  await call(hr, 'POST', '/hr/leave', { typeId: typeId('Sick leave'), fromDay: plus(weekday(-9, 3)), toDay: plus(weekday(-9, 3) + 1), employee: await number(hr, 'Arun Pillai') });
  const vikram = await signIn(sampleEmail('Vikram Shah'), password);
  const neha = await signIn(sampleEmail('Neha Iyer'), password);
  const rahul = await signIn(sampleEmail('Rahul Menon'), password);
  // Three working days across the holiday, already approved; another waiting, on days that overlap it.
  const { id } = await call<{ id: string }>(vikram, 'POST', '/hr/leave', { typeId: typeId('Earned leave'), fromDay: plus(monday), toDay: plus(monday + 3), reason: 'A family wedding' });
  await call(rahul, 'POST', `/hr/leave/${id}/decide`, { decision: 'approve' });
  await call(neha, 'POST', '/hr/leave', { typeId: typeId('Casual leave'), fromDay: plus(monday + 2), toDay: plus(monday + 2), halfEnd: true, reason: 'Moving house' });
}
/** Two goals, and an opening with candidates, one of them interviewed tomorrow. */
async function addGoalsAndHiring(hr: string, password: string) {
  const neha = await signIn(sampleEmail('Neha Iyer'), password);
  const rahul = await signIn(sampleEmail('Rahul Menon'), password);
  await call(neha, 'POST', `/hr/employees/${await number(hr, 'Neha Iyer')}/goals`, { title: 'Write ten help articles', detail: 'For the questions people ask most', dueOn: plus(90) });
  await call(rahul, 'POST', `/hr/employees/${await number(hr, 'Vikram Shah')}/goals`, { title: 'Replace the Pune office switches', dueOn: plus(60) });
  const { id } = await call<{ id: string }>(hr, 'POST', '/hr/openings', { title: 'Service Desk Analyst', location: 'Bengaluru', hiringManager: await number(hr, 'Rahul Menon'), description: 'Answers and solves what people report.' });
  const add = async (name: string) => {
    const body = new FormData();
    body.set('name', name);
    body.set('email', sampleEmail(name));
    body.set('source', 'Made up');
    return (await call<{ id: string }>(hr, 'POST', `/hr/openings/${id}/candidates`, body)).id;
  };
  const invited = await add('Isha Bose');
  await add('Karan Gill');
  await call(rahul, 'POST', `/hr/candidates/${invited}/interviews`, { startsAt: new Date(Date.now() + 86_400_000).toISOString(), minutes: 45, place: 'Meeting room 1', interviewers: [await number(hr, 'Neha Iyer')] });
}
const number = async (hr: string, name: string) => (await call<{ items: { number: string }[] }>(hr, 'GET', `/hr/employees?q=${encodeURIComponent(name)}`)).items[0].number;

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const password = process.env.SAMPLE_PASSWORD;
  if (!databaseUrl) throw new Error('Set DATABASE_URL');
  if (!password) throw new Error('Set SAMPLE_PASSWORD, the one the sample people were loaded with');

  let hrId: string;
  const db = drizzle({ connection: databaseUrl, schema });
  try {
    const person = (name: string) => db.query.users.findFirst({ where: eq(users.email, sampleEmail(name)) });
    const admin = await person(ADMIN);
    if (!admin) throw new Error(`${ADMIN} isn’t here yet: load the sample people first, with pnpm db:samples`);
    let hr = await person(HR);
    if (!hr) {
      const passwordHash = await new PasswordHasher().hash(password);
      [hr] = await db.insert(users).values({ orgId: admin.orgId, email: sampleEmail(HR), name: HR, roles: ['requester'], passwordHash, emailVerified: true }).returning();
    }
    hrId = hr.id;
  } finally {
    await db.$client.end();
  }

  const admin = await signIn(sampleEmail(ADMIN), password);
  const holders = await call<{ id: string }[]>(admin, 'GET', '/organisation/hr-people');
  if (holders.length && !holders.some((h) => h.id === hrId)) throw new Error('Someone else has the HR role here, so this may not be a workspace for made-up employees. None were added.');
  await call(admin, 'PATCH', '/organisation', { hrEnabled: true, ...(!holders.length && { firstHrUserId: hrId }) });

  const hr = await signIn(sampleEmail(HR), password);
  const { ok, problems, created } = await call<{ ok: boolean; problems: { line: number; message: string }[]; created: unknown[] }>(hr, 'POST', '/hr/employees/import', { csv: [HEADER, ...PEOPLE.map(row)].join('\n') });
  if (!ok) throw new Error(problems.map((p) => `Line ${p.line}: ${p.message}`).join('\n'));
  if (!created.length) return console.log('The sample employees are already here, so none were added.');
  const neha = await signIn(sampleEmail('Neha Iyer'), password);
  await call(neha, 'POST', '/hr/me/corrections', { message: 'I moved last month. My address is now 21 Sample Avenue, Bengaluru.' });
  await addLeave(hr, password);
  await addGoalsAndHiring(hr, password);
  console.log(`Added ${created.length} made-up employees. ${HR} works in HR and signs in with the sample password.`);
  console.log('Before real employees go in this workspace, give the HR role to someone real and take it from her.');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
