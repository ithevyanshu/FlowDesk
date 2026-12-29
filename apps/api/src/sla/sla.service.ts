import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  eq,
  isNotNull,
  isNull,
  lte,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import type { Db } from '../database/db.js';
import {
  auditLog,
  businessCalendars,
  groups,
  holidays,
  organisations,
  slaPolicies,
  ticketComments,
  tickets,
  ticketSlas,
  users,
  type Priority,
  type TicketType,
} from '../database/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { inOrg, orgId, withOrg } from '../tenancy/tenant.js';
import {
  addBusinessMinutes,
  businessMinutesBetween,
  type Calendar,
} from './business-time.js';

/** Anything that runs queries: the database or a transaction. */
type Executor = Pick<Db, 'select' | 'insert' | 'update'>;
type SlaRow = typeof ticketSlas.$inferSelect;
/** What decides which definition a ticket gets. */
type SlaTicket = {
  id: string;
  priority: Priority;
  type: TicketType;
  companyId: string | null;
};

/** Resolved tickets close themselves after this many days without a reply from the requester. */
export const AUTO_CLOSE_DAYS = 3;
const CALENDAR_TTL = 60_000;

export const SLA_STATES = [
  'on_track',
  'at_risk',
  'breached',
  'paused',
  'met',
] as const;
export type SlaState = (typeof SLA_STATES)[number];

/** A clock's state at `now`, from its timestamps alone. */
export function slaState(
  row: Pick<
    SlaRow,
    'dueAt' | 'warnAt' | 'pausedAt' | 'stoppedAt' | 'breachedAt'
  >,
  now = new Date(),
): SlaState {
  if (row.stoppedAt)
    return row.breachedAt || row.stoppedAt > row.dueAt ? 'breached' : 'met';
  if (row.breachedAt || (!row.pausedAt && row.dueAt <= now)) return 'breached';
  if (row.pausedAt) return 'paused';
  return row.warnAt && row.warnAt <= now ? 'at_risk' : 'on_track';
}

/**
 * Response and resolution clocks per ticket, measured on the SLA policy's
 * calendar (24x7 when it has none). Ticket changes start, pause, resume and
 * stop them; the sweep raises warnings and breaches.
 */
@Injectable()
export class SlaService {
  private readonly calendars = new Map<
    string,
    { calendar: Calendar; loadedAt: number }
  >();

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly notifications: NotificationsService,
  ) {}

  /** Starts both clocks for a ticket entering fulfilment. No matching policy: no clocks. */
  async start(tx: Executor, ticket: SlaTicket, now: Date) {
    const policy = await this.policyFor(ticket);
    if (!policy) return;
    const calendar = await this.calendar(policy.calendarId);
    const rows = (['response', 'resolution'] as const).map((kind) => {
      const target =
        kind === 'response' ? policy.responseMinutes : policy.resolutionMinutes;
      return {
        ticketId: ticket.id,
        kind,
        policyId: policy.id,
        targetMinutes: target,
        calendarId: policy.calendarId,
        startedAt: now,
        ...schedule(now, target, target, policy.warnAtPercent, calendar),
      };
    });
    await tx.insert(ticketSlas).values(rows).onConflictDoNothing();
  }

  /** The first response arrived. */
  stopResponse(tx: Executor, ticketId: string, now: Date) {
    return this.stop(tx, ticketId, now, 'response');
  }

  /** Closed or rejected: every clock stops for good. */
  stopAll(tx: Executor, ticketId: string, now: Date) {
    return this.stop(tx, ticketId, now);
  }

  /** On hold, or resolved and waiting for the requester: the resolution clock stops counting. */
  async pauseResolution(tx: Executor, ticketId: string, now: Date) {
    await tx
      .update(ticketSlas)
      .set({ pausedAt: now })
      .where(
        and(
          eq(ticketSlas.ticketId, ticketId),
          eq(ticketSlas.kind, 'resolution'),
          isNull(ticketSlas.pausedAt),
          isNull(ticketSlas.stoppedAt),
        ),
      );
  }

  /** Back in progress: what was left when it paused is left now, measured from now. */
  async resumeResolution(tx: Executor, ticketId: string, now: Date) {
    const [row] = await tx
      .select({ sla: ticketSlas, warnAtPercent: slaPolicies.warnAtPercent })
      .from(ticketSlas)
      .innerJoin(slaPolicies, eq(slaPolicies.id, ticketSlas.policyId))
      .where(
        and(
          eq(ticketSlas.ticketId, ticketId),
          eq(ticketSlas.kind, 'resolution'),
          isNotNull(ticketSlas.pausedAt),
          isNull(ticketSlas.stoppedAt),
        ),
      );
    if (!row) return;
    const { sla } = row;
    const calendar = await this.calendar(sla.calendarId);
    const left = businessMinutesBetween(sla.pausedAt!, sla.dueAt, calendar);
    // Already overdue when it paused: it stays due when it was.
    const timing =
      left > 0
        ? schedule(now, left, sla.targetMinutes, row.warnAtPercent, calendar)
        : {};
    await tx
      .update(ticketSlas)
      .set({ ...timing, pausedAt: null })
      .where(eq(ticketSlas.id, sla.id));
  }

  /**
   * Clocks for a ticket that has none because no definition covered it until now: it was given a
   * customer who has one. They count from now.
   */
  async startMissing(
    tx: Executor,
    ticket: SlaTicket & {
      status: string;
      firstRespondedAt: Date | null;
    },
    now: Date,
  ) {
    const [any] = await tx
      .select({ id: ticketSlas.id })
      .from(ticketSlas)
      .where(eq(ticketSlas.ticketId, ticket.id))
      .limit(1);
    if (any) return;
    await this.start(tx, ticket, now);
    if (ticket.firstRespondedAt) await this.stopResponse(tx, ticket.id, now);
    if (ticket.status === 'on_hold')
      await this.pauseResolution(tx, ticket.id, now);
  }

  /**
   * A new priority or customer brings a new policy: the time already used counts against
   * the new target. A clock that wasn't breached under the new target is no
   * longer breached; the history keeps the earlier breach.
   */
  async reprioritise(tx: Executor, ticket: SlaTicket, now: Date) {
    const policy = await this.policyFor(ticket);
    if (!policy) return;
    const rows = await tx
      .select()
      .from(ticketSlas)
      .where(
        and(eq(ticketSlas.ticketId, ticket.id), isNull(ticketSlas.stoppedAt)),
      );
    const calendar = await this.calendar(policy.calendarId);
    for (const row of rows) {
      const target =
        row.kind === 'response'
          ? policy.responseMinutes
          : policy.resolutionMinutes;
      // Measured from when the clock last ran: now, or when it paused.
      const from = row.pausedAt ?? now;
      const used =
        row.targetMinutes -
        businessMinutesBetween(
          from,
          row.dueAt,
          await this.calendar(row.calendarId),
        );
      const timing = schedule(
        from,
        target - used,
        target,
        policy.warnAtPercent,
        calendar,
      );
      await tx
        .update(ticketSlas)
        .set({
          policyId: policy.id,
          targetMinutes: target,
          calendarId: policy.calendarId,
          ...timing,
          warnedAt: timing.warnAt > from ? null : row.warnedAt,
          breachedAt: timing.dueAt > from ? null : row.breachedAt,
        })
        .where(eq(ticketSlas.id, row.id));
    }
  }

  /** The ticket's clocks with their state and working minutes left. */
  async forTicket(ticketId: string, now = new Date()) {
    const rows = await this.db
      .select({
        row: ticketSlas,
        definition: { id: slaPolicies.id, name: slaPolicies.name },
      })
      .from(ticketSlas)
      .innerJoin(slaPolicies, eq(slaPolicies.id, ticketSlas.policyId))
      .where(eq(ticketSlas.ticketId, ticketId))
      .orderBy(asc(ticketSlas.kind));
    return Promise.all(
      rows.map(async ({ row, definition }) => ({
        id: row.id,
        kind: row.kind,
        definition,
        breachedAt: row.breachedAt,
        targetMinutes: row.targetMinutes,
        businessHours: !!row.calendarId,
        startedAt: row.startedAt,
        dueAt: row.dueAt,
        stoppedAt: row.stoppedAt,
        pausedAt: row.pausedAt,
        state: slaState(row, now),
        minutesLeft: row.stoppedAt
          ? null
          : Math.round(
              businessMinutesBetween(
                row.pausedAt ?? now,
                row.dueAt,
                await this.calendar(row.calendarId),
              ),
            ),
      })),
    );
  }

  /**
   * Run every minute by the queue: warns at the policy's percentage, marks
   * breaches, and closes tickets left resolved without a reply. Each step is
   * conditional on the row still needing it, so overlapping runs are harmless.
   */
  async sweep(now = new Date()) {
    const escalate = async (kind: 'warn' | 'breach') => {
      const due = kind === 'warn' ? ticketSlas.warnAt : ticketSlas.dueAt;
      const mark =
        kind === 'warn' ? ticketSlas.warnedAt : ticketSlas.breachedAt;
      const candidates = await this.db
        .select({
          id: ticketSlas.id,
          orgId: tickets.orgId,
          ticketId: ticketSlas.ticketId,
          kind: ticketSlas.kind,
          dueAt: ticketSlas.dueAt,
          manager: users.name,
        })
        .from(ticketSlas)
        .innerJoin(tickets, eq(tickets.id, ticketSlas.ticketId))
        .leftJoin(groups, eq(groups.id, tickets.assignedGroupId))
        .leftJoin(users, eq(users.id, groups.managerId))
        .where(
          and(
            lte(due, now),
            isNull(mark),
            isNull(ticketSlas.stoppedAt),
            isNull(ticketSlas.pausedAt),
          ),
        );
      let count = 0;
      // Across every workspace: each clock's work runs as its ticket's workspace.
      for (const c of candidates) {
        await withOrg(c.orgId, () =>
          this.db.transaction(async (tx) => {
            const set =
              kind === 'warn'
                ? { warnedAt: now }
                : {
                    breachedAt: now,
                    warnedAt: sql`coalesce(${ticketSlas.warnedAt}, ${now})`,
                  };
            const done = await tx
              .update(ticketSlas)
              .set(set)
              .where(and(eq(ticketSlas.id, c.id), isNull(mark)))
              .returning({ id: ticketSlas.id });
            if (!done.length) return;
            count++;
            await tx.insert(auditLog).values({
              orgId: c.orgId,
              entityType: 'ticket',
              entityId: c.ticketId,
              actorId: null,
              action: kind === 'warn' ? 'sla_warning' : 'sla_breached',
              changes: {
                sla: { from: null, to: c.kind },
                due: { from: null, to: c.dueAt.toISOString() },
                // Who is escalated to; ITSM-11 emails them.
                ...(c.manager && {
                  escalatedTo: { from: null, to: c.manager },
                }),
              },
            });
            await this.notifications.notify(tx, {
              type: 'sla',
              ticketId: c.ticketId,
              level: kind === 'warn' ? 'warning' : 'breach',
              clock: c.kind,
              dueAt: c.dueAt.toISOString(),
            });
          }),
        );
      }
      return count;
    };

    const warned = await escalate('warn');
    const breached = await escalate('breach');
    const closed = await this.autoClose(now);
    return { warned, breached, closed };
  }

  private async autoClose(now: Date) {
    const cutoff = new Date(now.getTime() - AUTO_CLOSE_DAYS * 24 * 60 * 60_000);
    const stale = await this.db
      .select({ id: tickets.id, orgId: tickets.orgId })
      .from(tickets)
      .where(
        and(
          eq(tickets.status, 'resolved'),
          lte(tickets.resolvedAt, cutoff),
          // A reply from the requester since the cutoff keeps it open for them.
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(ticketComments)
              .where(
                and(
                  eq(ticketComments.ticketId, tickets.id),
                  eq(ticketComments.authorId, tickets.requesterId),
                  eq(ticketComments.internal, false),
                  sql`${ticketComments.createdAt} > ${cutoff}`,
                ),
              ),
          ),
        ),
      );
    let count = 0;
    for (const { id, orgId } of stale) {
      await withOrg(orgId, () =>
        this.db.transaction(async (tx) => {
          const done = await tx
            .update(tickets)
            .set({ status: 'closed', closedAt: now })
            .where(and(eq(tickets.id, id), eq(tickets.status, 'resolved')))
            .returning({ id: tickets.id });
          if (!done.length) return;
          count++;
          await this.stopAll(tx, id, now);
          await tx.insert(auditLog).values({
            orgId,
            entityType: 'ticket',
            entityId: id,
            actorId: null,
            action: 'status_changed',
            changes: {
              status: { from: 'resolved', to: 'closed' },
              reason: {
                from: null,
                to: `No reply for ${AUTO_CLOSE_DAYS} days after it was resolved`,
              },
            },
          });
          await this.notifications.notify(tx, {
            type: 'status',
            ticketId: id,
            actorId: null,
            to: 'closed',
            note: null,
          });
        }),
      );
    }
    return count;
  }

  private async stop(
    tx: Executor,
    ticketId: string,
    now: Date,
    kind?: 'response' | 'resolution',
  ) {
    // A paused clock stops at the moment it paused: the pause didn't count.
    await tx
      .update(ticketSlas)
      .set({ stoppedAt: sql`coalesce(${ticketSlas.pausedAt}, ${now})` })
      .where(
        and(
          eq(ticketSlas.ticketId, ticketId),
          isNull(ticketSlas.stoppedAt),
          kind ? eq(ticketSlas.kind, kind) : undefined,
        ),
      );
  }

  private async policyFor({ priority, type, companyId }: SlaTicket) {
    const rows = await this.db
      .select()
      .from(slaPolicies)
      .where(
        and(
          inOrg(slaPolicies.orgId),
          eq(slaPolicies.priority, priority),
          eq(slaPolicies.active, true),
          or(eq(slaPolicies.ticketType, type), isNull(slaPolicies.ticketType)),
          // A customer's own only count while the workspace uses the CRM.
          or(
            sql`${slaPolicies.companyIds} = '{}'`,
            companyId
              ? sql`${companyId} = any(${slaPolicies.companyIds}) and exists (select 1 from ${organisations} o where o.id = ${orgId()} and o.crm_enabled)`
              : undefined,
          ),
        ),
      );
    // The customer's own policy wins over the one for everyone, then one for this ticket type over one for both.
    const rank = (p: (typeof rows)[number]) =>
      (p.companyIds.length ? 2 : 0) + (p.ticketType ? 1 : 0);
    return rows.sort((a, b) => rank(b) - rank(a))[0];
  }

  /** A business calendar with its holidays, cached for a minute. */
  async calendar(id: string | null): Promise<Calendar | null> {
    if (!id) return null;
    const cached = this.calendars.get(id);
    if (cached && Date.now() - cached.loadedAt < CALENDAR_TTL)
      return cached.calendar;
    const row = await this.db.query.businessCalendars.findFirst({
      where: eq(businessCalendars.id, id),
    });
    if (!row) return null;
    const days = await this.db
      .select({ date: holidays.date })
      .from(holidays)
      .where(eq(holidays.calendarId, id));
    const calendar = {
      timeZone: row.timeZone,
      workingHours: row.workingHours,
      holidays: new Set(days.map((d) => d.date)),
    };
    this.calendars.set(id, { calendar, loadedAt: Date.now() });
    return calendar;
  }
}

/**
 * When a clock with `left` working minutes to go from `from` is due, and when
 * it should warn (when the share of `target` given by warnAtPercent is used).
 * Nothing left: due, and warned, at `from`.
 */
function schedule(
  from: Date,
  left: number,
  target: number,
  warnAtPercent: number,
  calendar: Calendar | null,
) {
  if (left <= 0) return { dueAt: from, warnAt: from };
  const untilWarn = left - Math.ceil((target * (100 - warnAtPercent)) / 100);
  return {
    dueAt: addBusinessMinutes(from, left, calendar),
    warnAt:
      untilWarn > 0 ? addBusinessMinutes(from, untilWarn, calendar) : from,
  };
}
