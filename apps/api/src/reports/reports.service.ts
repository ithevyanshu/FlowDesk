import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, gte, inArray, lt, min, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { ticketSlas, tickets } from '../database/schema.js';
import { ACTIVE_STATUSES, slaFlagged } from '../sla/sla-flags.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import type { SummaryQuery } from './reports.schemas.js';

export type Bucket = 'day' | 'week' | 'month';
const DAY = 86_400_000;

/** Days for up to two months, weeks up to a year, months beyond. */
export function bucketFor(from: Date, to: Date): Bucket {
  const days = (to.getTime() - from.getTime()) / DAY;
  return days <= 62 ? 'day' : days <= 366 ? 'week' : 'month';
}

/** Met and breached as a whole percentage of the clocks that have an outcome; null with none. */
export function compliance(met: number, breached: number): number | null {
  return met + breached ? Math.round((met / (met + breached)) * 100) : null;
}

/**
 * Desk performance for tickets opened in a period: how many came in and were resolved over
 * time, how the SLA clocks went, how long resolution took, and what needs attention now.
 */
@Injectable()
export class ReportsService {
  /** Trend buckets start at midnight here; the business calendar's zone by default. */
  private readonly timeZone = process.env.REPORT_TIME_ZONE ?? 'Asia/Kolkata';

  constructor(@InjectDrizzle() private readonly db: Db) {}

  async summary(query: SummaryQuery) {
    const to = query.to ?? new Date();
    let from = query.from;
    if (!from) {
      // All time: from the first ticket, but at least the last 30 days so the trend has a shape.
      const [first] = await this.db.select({ at: min(tickets.createdAt) }).from(tickets).where(inOrg(tickets.orgId));
      const monthAgo = new Date(to.getTime() - 30 * DAY);
      from = first.at && first.at < monthAgo ? first.at : monthAgo;
    }
    // Everything below counts this workspace's tickets only.
    const opened = and(inOrg(tickets.orgId), gte(tickets.createdAt, from), lt(tickets.createdAt, to))!;
    const bucket = bucketFor(from, to);

    const [trend, slas, resolution, attention] = await Promise.all([
      this.trend(from, to, bucket),
      this.slas(opened),
      this.resolution(opened),
      this.attention(),
    ]);
    return { from, to, bucket, timeZone: this.timeZone, trend, sla: slas, resolution, ...attention };
  }

  /** Tickets opened and resolved in each bucket of the period. */
  private async trend(from: Date, to: Date, bucket: Bucket) {
    const unit = sql.raw(`'${bucket}'`);
    const step = sql.raw(`interval '1 ${bucket}'`);
    const tz = this.timeZone;
    const f = from.toISOString();
    const t = to.toISOString();
    const org = orgId();
    const { rows } = await this.db.execute<{ start: string; created: number; resolved: number }>(sql`
      with buckets as (
        select gs as local_start,
               (gs at time zone ${tz}) as starts,
               ((gs + ${step}) at time zone ${tz}) as ends
        from generate_series(
          date_trunc(${unit}, ${f}::timestamptz at time zone ${tz}),
          date_trunc(${unit}, (${t}::timestamptz - interval '1 microsecond') at time zone ${tz}),
          ${step}
        ) gs
      )
      select to_char(b.local_start, 'YYYY-MM-DD') as start,
        (select count(*) from tickets x
          where x.org_id = ${org} and x.created_at >= greatest(b.starts, ${f}::timestamptz) and x.created_at < least(b.ends, ${t}::timestamptz))::int as created,
        (select count(*) from tickets x
          where x.org_id = ${org} and x.resolved_at >= greatest(b.starts, ${f}::timestamptz) and x.resolved_at < least(b.ends, ${t}::timestamptz))::int as resolved
      from buckets b
      order by b.local_start`);
    return rows;
  }

  /** For each clock: met (stopped in time), breached, and still running, over tickets opened in the period. */
  private async slas(opened: SQL) {
    const rows = await this.db
      .select({
        kind: ticketSlas.kind,
        met: sql<number>`count(*) filter (where ${ticketSlas.stoppedAt} is not null and ${ticketSlas.breachedAt} is null)::int`,
        breached: sql<number>`count(*) filter (where ${ticketSlas.breachedAt} is not null)::int`,
        running: sql<number>`count(*) filter (where ${ticketSlas.stoppedAt} is null and ${ticketSlas.breachedAt} is null)::int`,
      })
      .from(ticketSlas)
      .innerJoin(tickets, sql`${tickets.id} = ${ticketSlas.ticketId}`)
      .where(opened)
      .groupBy(ticketSlas.kind);
    const of = (kind: 'response' | 'resolution') => {
      const r = rows.find((x) => x.kind === kind) ?? { met: 0, breached: 0, running: 0 };
      return { met: r.met, breached: r.breached, running: r.running, compliance: compliance(r.met, r.breached) };
    };
    return { response: of('response'), resolution: of('resolution') };
  }

  /** Elapsed hours from opening to resolution, for tickets opened in the period and resolved. */
  private async resolution(opened: SQL) {
    const hours = sql`extract(epoch from ${tickets.resolvedAt} - ${tickets.createdAt}) / 3600`;
    const [r] = await this.db
      .select({
        resolved: count(),
        medianHours: sql<number | null>`percentile_cont(0.5) within group (order by ${hours})`,
        p90Hours: sql<number | null>`percentile_cont(0.9) within group (order by ${hours})`,
      })
      .from(tickets)
      .where(and(opened, sql`${tickets.resolvedAt} is not null`));
    const round = (v: number | null) => (v === null ? null : Math.round(Number(v) * 10) / 10);
    return { resolved: r.resolved, medianHours: round(r.medianHours), p90Hours: round(r.p90Hours) };
  }

  /** Open tickets whose clocks need attention now, whenever they were opened. */
  private async attention() {
    const active = and(inOrg(tickets.orgId), inArray(tickets.status, [...ACTIVE_STATUSES]));
    const [[atRisk], [breached]] = await Promise.all([
      this.db.select({ n: count() }).from(tickets).where(and(active, slaFlagged(this.db, 'at_risk'))),
      this.db.select({ n: count() }).from(tickets).where(and(active, slaFlagged(this.db, 'breached'))),
    ]);
    return { atRisk: atRisk.n, breachedOpen: breached.n };
  }
}
