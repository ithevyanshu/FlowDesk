// Gives someone the HR role from the server, for when nobody in HR can sign in: an admin can't, as
// that would open every employee record to them. It's written in the HR log like any other.
//
//   pnpm hr:give someone@example.com                       (dev)
//   inside the pilot's api container: node dist/hr/give-hr-role.js someone@example.com
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../database/schema.js';
import { hrLog, users } from '../database/schema.js';
import { normalizeEmail } from '../users/normalize-email.js';

const email = process.argv[2];
if (!email || !process.env.DATABASE_URL) {
  console.error('Usage: give-hr-role <email>, with DATABASE_URL set');
  process.exit(1);
}
const db = drizzle({ connection: process.env.DATABASE_URL, schema });
try {
  await db.transaction(async (tx) => {
    const [person] = await tx.select().from(users).where(eq(users.email, normalizeEmail(email))).for('update');
    if (!person) throw new Error('Nobody has that email');
    if (!person.active || person.roles.includes('customer')) throw new Error('They can’t sign in, or are a customer');
    if (person.roles.includes('hr')) throw new Error('They have the HR role already');
    await tx.update(users).set({ roles: [...person.roles, 'hr'] }).where(eq(users.id, person.id));
    await tx.insert(hrLog).values({ orgId: person.orgId, actorName: 'Someone on the server', action: 'hr_given', changes: { person: { from: null, to: person.name } } });
    console.log(`${person.name} has the HR role now.`);
  });
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
