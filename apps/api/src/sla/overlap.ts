import { ConflictException } from '@nestjs/common';
import { and, arrayOverlaps, eq, isNull, ne, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { slaPolicies } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';

/**
 * Refuses a definition just written that covers the same tickets as another active one: the same
 * priority and ticket type, for everyone or for a company both name. Call it in the transaction
 * that wrote the row; the lock makes two at once take turns.
 */
export async function checkOverlap(tx: Pick<Db, 'select' | 'execute'>, id: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sla:${orgId()}`}))`);
  const [row] = await tx
    .select()
    .from(slaPolicies)
    .where(and(eq(slaPolicies.id, id), inOrg(slaPolicies.orgId)));
  if (!row?.active) return;
  const [other] = await tx
    .select({ name: slaPolicies.name })
    .from(slaPolicies)
    .where(
      and(
        inOrg(slaPolicies.orgId),
        ne(slaPolicies.id, id),
        eq(slaPolicies.active, true),
        eq(slaPolicies.priority, row.priority),
        row.ticketType ? eq(slaPolicies.ticketType, row.ticketType) : isNull(slaPolicies.ticketType),
        row.companyIds.length ? arrayOverlaps(slaPolicies.companyIds, row.companyIds) : sql`${slaPolicies.companyIds} = '{}'`,
      ),
    )
    .limit(1);
  if (other)
    throw new ConflictException(
      `Another active definition${other.name ? `, “${other.name}”,` : ''} already covers this priority and ticket type${row.companyIds.length ? ' for one of these companies' : ''}. Make that one inactive first.`,
    );
}
