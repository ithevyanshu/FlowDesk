import { eq, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { organisations } from '../database/schema.js';
import { orgId } from './tenant.js';

/** The counter each kind of record takes its numbers from. Incidents and requests share one. */
const COUNTERS = {
  ticket: 'ticketCounter',
  subtask: 'subtaskCounter',
  problem: 'problemCounter',
  change: 'changeCounter',
  asset: 'assetCounter',
  company: 'companyCounter',
  deal: 'dealCounter',
  quote: 'quoteCounter',
  employee: 'employeeCounter',
} as const;

/**
 * The next number of a kind of record in the current workspace. Taken inside the caller's
 * transaction: the row lock keeps two records made at once from sharing a number.
 */
export async function nextNumber(tx: Pick<Db, 'update'>, kind: keyof typeof COUNTERS) {
  const key = COUNTERS[kind];
  const column = organisations[key];
  const [row] = await tx
    .update(organisations)
    .set({ [key]: sql`${column} + 1` })
    .where(eq(organisations.id, orgId()))
    .returning({ n: column });
  return row.n;
}
