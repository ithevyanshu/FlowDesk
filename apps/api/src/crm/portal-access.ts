import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { contacts, organisations, users } from '../database/schema.js';
import { isCustomer, type User } from '../users/user.js';

/**
 * Whether this account may be used to sign in. Everyone here may; a customer only while the contact
 * their account belongs to is active and the workspace uses the CRM. Asked on every request, so
 * switching either off ends their sessions there and then.
 */
export async function maySignIn(db: Pick<Db, 'select'>, user: Pick<User, 'id' | 'roles'>) {
  if (!isCustomer(user)) return true;
  const [open] = await db
    .select({ one: sql`1` })
    .from(contacts)
    .innerJoin(organisations, and(eq(organisations.id, contacts.orgId), eq(organisations.crmEnabled, true)))
    .innerJoin(users, and(eq(users.id, contacts.userId), eq(users.orgId, contacts.orgId)))
    .where(and(eq(contacts.userId, user.id), eq(contacts.active, true)))
    .limit(1);
  return !!open;
}
