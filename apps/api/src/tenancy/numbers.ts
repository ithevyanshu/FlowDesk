import { eq, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { organisations } from '../database/schema.js';
import { orgId } from './tenant.js';

/**
 * The next ticket or subtask number in the current workspace. Taken inside the caller's
 * transaction: the row lock keeps two tickets raised at once from sharing a number.
 */
export async function nextNumber(tx: Pick<Db, 'update'>, kind: 'ticket' | 'subtask') {
  const column = kind === 'ticket' ? organisations.ticketCounter : organisations.subtaskCounter;
  const [row] = await tx
    .update(organisations)
    .set(kind === 'ticket' ? { ticketCounter: sql`${column} + 1` } : { subtaskCounter: sql`${column} + 1` })
    .where(eq(organisations.id, orgId()))
    .returning({ n: column });
  return row.n;
}
