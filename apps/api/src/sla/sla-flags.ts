import { and, eq, exists, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { ticketSlas, tickets } from '../database/schema.js';

export const SLA_FLAGS = ['at_risk', 'breached'] as const;
export type SlaFlag = (typeof SLA_FLAGS)[number];

/** The statuses in which the desk still owes the requester something: SLA flags only count these. */
export const ACTIVE_STATUSES = ['new', 'pending_approval', 'assigned', 'in_progress', 'on_hold'] as const;

/**
 * Tickets with a clock that is still running and has passed its warning (at risk) or its
 * target (breached). One definition, shared by the ticket list filter and the reports.
 */
export function slaFlagged(db: Db, flag: SlaFlag): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(ticketSlas)
      .where(
        and(
          eq(ticketSlas.ticketId, tickets.id),
          isNull(ticketSlas.stoppedAt),
          flag === 'breached' ? isNotNull(ticketSlas.breachedAt) : and(isNotNull(ticketSlas.warnedAt), isNull(ticketSlas.breachedAt)),
        ),
      ),
  );
}
