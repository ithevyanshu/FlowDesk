import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import { FieldsService } from '../fields/fields.service.js';
import type { Db } from '../database/db.js';
import {
  auditLog,
  businessCalendars,
  slaPolicies,
  tickets,
  ticketSlas,
} from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';
import { businessMinutesBetween } from './business-time.js';
import type {
  ListTicketSlasQuery,
  SlaDefinitionDto,
  UpdateSlaDefinitionDto,
} from './sla.schemas.js';
import { SlaService, slaState, type SlaState } from './sla.service.js';
import { ConfigRecorder } from '../config-sets/recorder.service.js';

/** Postgres' code for a unique index that would be broken. */
const UNIQUE_VIOLATION = '23505';

/**
 * SLA definitions (the targets per priority and ticket type) and the clocks they started on
 * tickets. A ticket keeps the target it started with: changing a definition affects new tickets.
 */
@Injectable()
export class SlaDefinitionsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly slaService: SlaService,
    private readonly fields: FieldsService,
    private readonly recorder: ConfigRecorder,
  ) {}

  async list() {
    const rows = await this.db
      .select({
        definition: slaPolicies,
        calendarName: businessCalendars.name,
        running: sql<number>`(select count(*)::int from ${ticketSlas} where ${ticketSlas.policyId} = ${slaPolicies.id} and ${ticketSlas.stoppedAt} is null)`,
      })
      .from(slaPolicies)
      .leftJoin(
        businessCalendars,
        eq(businessCalendars.id, slaPolicies.calendarId),
      )
      .where(inOrg(slaPolicies.orgId))
      .orderBy(
        desc(slaPolicies.active),
        asc(slaPolicies.priority),
        asc(slaPolicies.ticketType),
        asc(slaPolicies.name),
      );
    return rows.map((r) => ({
      ...r.definition,
      calendarName: r.calendarName,
      running: r.running,
    }));
  }

  async get(id: string) {
    const [row] = await this.db
      .select({ definition: slaPolicies, calendarName: businessCalendars.name })
      .from(slaPolicies)
      .leftJoin(
        businessCalendars,
        eq(businessCalendars.id, slaPolicies.calendarId),
      )
      .where(and(eq(slaPolicies.id, id), inOrg(slaPolicies.orgId)));
    if (!row) throw new NotFoundException('SLA definition not found');
    return { ...row.definition, calendarName: row.calendarName };
  }

  calendars() {
    return this.db
      .select({
        id: businessCalendars.id,
        name: businessCalendars.name,
        timeZone: businessCalendars.timeZone,
      })
      .from(businessCalendars)
      .where(inOrg(businessCalendars.orgId));
  }

  async create(actorId: string, input: SlaDefinitionDto) {
    await this.checkCalendar(input.calendarId);
    const custom = this.fields.prepare('slas', {
      values: this.fields.valuesOf('slas', input),
      custom: input.custom,
      scope: 'create',
    });
    const id = await this.unique(() =>
      this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(slaPolicies)
          .values({
            ...input,
            description: input.description ?? '',
            custom,
            orgId: orgId(),
          })
          .returning();
        await tx
          .insert(auditLog)
          .values({
            orgId: orgId(),
            entityType: 'sla_definition',
            entityId: row.id,
            actorId,
            action: 'created',
            changes: { name: { from: null, to: row.name } },
          });
        await this.recorder.record(actorId, 'sla_policies', row.id, tx);
        return row.id;
      }),
    );
    return this.get(id);
  }

  async update(actorId: string, id: string, input: UpdateSlaDefinitionDto) {
    const before = await this.get(id);
    if (input.calendarId !== undefined)
      await this.checkCalendar(input.calendarId);
    const next = { ...before, ...input };
    if (next.resolutionMinutes < next.responseMinutes)
      throw new BadRequestException(
        'Resolution can’t be due before the first response',
      );
    const custom = this.fields.prepare('slas', {
      values: this.fields.valuesOf('slas', next),
      custom: input.custom,
      before: before.custom,
      scope: 'update',
    });
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [key, value] of Object.entries(input)) {
      if (key === 'custom') continue;
      const from = before[key as keyof typeof before];
      if (from !== value) changes[key] = { from, to: value };
    }
    Object.assign(
      changes,
      this.fields.describeChanges('slas', before.custom, custom),
    );
    if (!Object.keys(changes).length) return before;
    await this.unique(() =>
      this.db.transaction(async (tx) => {
        await tx
          .update(slaPolicies)
          .set({
            ...input,
            ...(input.custom && { custom }),
            updatedAt: new Date(),
          })
          .where(and(eq(slaPolicies.id, id), inOrg(slaPolicies.orgId)));
        await tx
          .insert(auditLog)
          .values({
            orgId: orgId(),
            entityType: 'sla_definition',
            entityId: id,
            actorId,
            action: 'updated',
            changes,
          });
        await this.recorder.record(actorId, 'sla_policies', id, tx);
      }),
    );
    return this.get(id);
  }

  /**
   * Every ticket's SLA clocks the person may see (tickets they can read), newest first.
   * The state filter mirrors slaState() in SQL.
   */
  async ticketSlas(user: User, query: ListTicketSlasQuery) {
    const readable = await this.access.ticketReadFilter(user, query.type);
    const now = new Date();
    const filters: SQL[] = [readable ?? sql`false`];
    if (query.kind) filters.push(eq(ticketSlas.kind, query.kind));
    if (query.definition)
      filters.push(eq(ticketSlas.policyId, query.definition));
    if (query.ticket) filters.push(eq(ticketSlas.ticketId, query.ticket));
    if (query.state?.length)
      filters.push(or(...query.state.map((s) => stateFilter(s, now)))!);
    const where = and(...filters);
    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          sla: ticketSlas,
          definition: { id: slaPolicies.id, name: slaPolicies.name },
          ticket: {
            id: tickets.id,
            number: tickets.number,
            title: tickets.title,
            type: tickets.type,
            priority: tickets.priority,
            status: tickets.status,
          },
        })
        .from(ticketSlas)
        .innerJoin(tickets, eq(tickets.id, ticketSlas.ticketId))
        .innerJoin(slaPolicies, eq(slaPolicies.id, ticketSlas.policyId))
        .where(where)
        .orderBy(desc(ticketSlas.startedAt), asc(ticketSlas.kind))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ total: count() })
        .from(ticketSlas)
        .innerJoin(tickets, eq(tickets.id, ticketSlas.ticketId))
        .where(where),
    ]);
    return {
      items: await Promise.all(
        rows.map(async ({ sla, definition, ticket }) => ({
          id: sla.id,
          kind: sla.kind,
          definition,
          ticket,
          targetMinutes: sla.targetMinutes,
          businessHours: !!sla.calendarId,
          startedAt: sla.startedAt,
          dueAt: sla.dueAt,
          pausedAt: sla.pausedAt,
          stoppedAt: sla.stoppedAt,
          breachedAt: sla.breachedAt,
          state: slaState(sla, now),
          minutesLeft: sla.stoppedAt
            ? null
            : Math.round(
                businessMinutesBetween(
                  sla.pausedAt ?? now,
                  sla.dueAt,
                  await this.slaService.calendar(sla.calendarId),
                ),
              ),
        })),
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private async checkCalendar(id: string | null) {
    if (
      id &&
      !(await this.db.query.businessCalendars.findFirst({
        where: and(
          eq(businessCalendars.id, id),
          inOrg(businessCalendars.orgId),
        ),
      }))
    ) {
      throw new BadRequestException('Business hours not found');
    }
  }

  private async unique<T>(run: () => Promise<T>) {
    try {
      return await run();
    } catch (error) {
      if (codeOf(error) === UNIQUE_VIOLATION) {
        throw new ConflictException(
          'Another active definition already covers this priority and ticket type. Make that one inactive first.',
        );
      }
      throw error;
    }
  }
}

function codeOf(error: unknown): string | undefined {
  for (
    let e = error as { code?: string; cause?: unknown } | undefined;
    e;
    e = e.cause as typeof e
  )
    if (e.code) return e.code;
  return undefined;
}

/** slaState() as a filter. */
function stateFilter(state: SlaState, now: Date): SQL {
  const running = and(
    isNull(ticketSlas.stoppedAt),
    isNull(ticketSlas.breachedAt),
  );
  switch (state) {
    case 'met':
      return and(
        isNotNull(ticketSlas.stoppedAt),
        isNull(ticketSlas.breachedAt),
        lte(ticketSlas.stoppedAt, ticketSlas.dueAt),
      )!;
    case 'breached':
      return or(
        isNotNull(ticketSlas.breachedAt),
        and(
          isNotNull(ticketSlas.stoppedAt),
          gt(ticketSlas.stoppedAt, ticketSlas.dueAt),
        ),
        and(
          isNull(ticketSlas.stoppedAt),
          isNull(ticketSlas.pausedAt),
          lte(ticketSlas.dueAt, now),
        ),
      )!;
    case 'paused':
      return and(running, isNotNull(ticketSlas.pausedAt))!;
    case 'at_risk':
      return and(
        running,
        isNull(ticketSlas.pausedAt),
        gt(ticketSlas.dueAt, now),
        lte(ticketSlas.warnAt, now),
      )!;
    case 'on_track':
      return and(
        running,
        isNull(ticketSlas.pausedAt),
        gt(ticketSlas.dueAt, now),
        or(isNull(ticketSlas.warnAt), gt(ticketSlas.warnAt, now)),
      )!;
  }
}
