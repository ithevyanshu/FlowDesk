import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import type { Db } from '../database/db.js';
import {
  auditLog,
  noticeServices,
  noticeUpdates,
  SERVICE_STATUSES,
  services,
  serviceSubscriptions,
  statusNotices,
  tickets,
  users,
  type ServiceStatus,
} from '../database/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { TicketMergeService } from '../tickets/ticket-merge.service.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { isStaff, type User } from '../users/user.js';
import type { CreateNoticeDto, ListNoticesQuery, NoticeUpdateDto, ServiceDto, UpdateNoticeDto } from './status.schemas.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Notice = typeof statusNotices.$inferSelect;

/** How far back the status page looks. */
export const HISTORY_DAYS = 7;
const OVER = ['closed', 'rejected'];

const worst = (list: ServiceStatus[]) => list.reduce<ServiceStatus>((a, b) => (SERVICE_STATUSES.indexOf(b) > SERVICE_STATUSES.indexOf(a) ? b : a), 'operational');
const isUniqueViolation = (e: unknown) => ((e as { code?: string })?.code ?? (e as { cause?: { code?: string } })?.cause?.code) === '23505';

/**
 * The services people depend on, and notices about trouble with them. A service's status is never
 * set by hand: it is the worst that any open notice says about it, so it can't be left wrong.
 */
@Injectable()
export class StatusService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly tickets: TicketsService,
    private readonly affected: TicketMergeService,
    private readonly notifications: NotificationsService,
  ) {}

  /** The status page: every service, what's wrong now, and the last week. */
  async page(user: User) {
    const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000);
    const [list, mine, notices] = await Promise.all([
      this.db
        .select()
        .from(services)
        .where(and(inOrg(services.orgId), eq(services.active, true)))
        .orderBy(asc(services.position), asc(sql`lower(${services.name})`)),
      this.db.select({ id: serviceSubscriptions.serviceId }).from(serviceSubscriptions).where(eq(serviceSubscriptions.userId, user.id)),
      this.describe(user, or(isNull(statusNotices.resolvedAt), gt(statusNotices.resolvedAt, since))!),
    ]);
    const active = notices.filter((n) => !n.resolvedAt);
    return {
      services: list.map(({ id, name, description }) => ({
        id,
        name,
        description,
        status: worst(active.flatMap((n) => n.services.filter((s) => s.id === id).map((s) => s.status))),
        subscribed: mine.some((m) => m.id === id),
      })),
      notices: active,
      recent: notices.filter((n) => n.resolvedAt),
      historyDays: HISTORY_DAYS,
    };
  }

  /** Only what's wrong now, for the portal's banner, AgentDesk and the ticket form. */
  active(user: User) {
    return this.describe(user, isNull(statusNotices.resolvedAt));
  }

  /** Notices that are over, newest first. */
  async past(user: User, { page, pageSize }: ListNoticesQuery) {
    const where = isNotNull(statusNotices.resolvedAt);
    const [items, [total]] = await Promise.all([
      this.describe(user, where, { limit: pageSize, offset: (page - 1) * pageSize }),
      this.db
        .select({ n: count() })
        .from(statusNotices)
        .where(and(inOrg(statusNotices.orgId), where)),
    ]);
    return { items, total: total.n, page, pageSize };
  }

  async findNotice(user: User, id: string) {
    const [notice] = await this.describe(user, eq(statusNotices.id, id));
    if (!notice) throw new NotFoundException('Notice not found');
    return notice;
  }

  // ---------------------------------------------------------------- services

  /** Every service, switched-off ones included, for whoever sets them up. */
  services() {
    return this.db
      .select()
      .from(services)
      .where(inOrg(services.orgId))
      .orderBy(asc(services.position), asc(sql`lower(${services.name})`));
  }

  async saveService(user: User, id: string | null, input: ServiceDto) {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = id
          ? await tx
              .update(services)
              .set(input)
              .where(and(eq(services.id, id), inOrg(services.orgId)))
              .returning()
          : await tx
              .insert(services)
              .values({ ...input, orgId: orgId() })
              .returning();
        if (!row) throw new NotFoundException('Service not found');
        await this.audit(tx, 'service', row.id, user.id, id ? 'updated' : 'created', { name: { from: null, to: row.name }, active: { from: null, to: row.active } });
        return row;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(`There is a service called ${input.name} already`);
      throw e;
    }
  }

  async subscribe(user: User, serviceId: string, on: boolean) {
    await this.known([serviceId]);
    if (on) await this.db.insert(serviceSubscriptions).values({ serviceId, userId: user.id }).onConflictDoNothing();
    else await this.db.delete(serviceSubscriptions).where(and(eq(serviceSubscriptions.serviceId, serviceId), eq(serviceSubscriptions.userId, user.id)));
    return { subscribed: on };
  }

  // ---------------------------------------------------------------- notices

  async post(user: User, input: CreateNoticeDto) {
    const ids = input.services.map((s) => s.serviceId);
    await this.known(ids);
    const ticketId = input.incident ? await this.incident(user, input.incident) : null;
    const id = await this.db.transaction(async (tx) => {
      const before = await this.statuses(tx, ids);
      const [notice] = await tx
        .insert(statusNotices)
        .values({ orgId: orgId(), title: input.title, startedAt: input.startedAt ?? new Date(), ticketId, createdById: user.id })
        .returning();
      await tx.insert(noticeServices).values(input.services.map(({ serviceId, status }) => ({ noticeId: notice.id, serviceId, status, peak: status })));
      await this.say(tx, user, notice, input.message, before);
      await this.audit(tx, 'status_notice', notice.id, user.id, 'created', {
        title: { from: null, to: input.title },
        incident: { from: null, to: input.incident ?? null },
      });
      return notice.id;
    });
    return this.findNotice(user, id);
  }

  /** Its title, and the incident it belongs to. */
  async edit(user: User, id: string, input: UpdateNoticeDto) {
    const before = await this.row(id);
    const set = {
      ...(input.title && { title: input.title }),
      ...(input.incident !== undefined && { ticketId: input.incident && (await this.incident(user, input.incident)) }),
    };
    if (Object.keys(set).length)
      await this.db.transaction(async (tx) => {
        await tx.update(statusNotices).set(set).where(eq(statusNotices.id, id));
        await this.audit(tx, 'status_notice', id, user.id, 'updated', {
          ...(input.title && input.title !== before.title && { title: { from: before.title, to: input.title } }),
          ...(input.incident !== undefined && { incident: { from: before.ticketId, to: input.incident } }),
        });
      });
    return this.findNotice(user, id);
  }

  /** Adds an update: what's new, how its services are now, and whether it's over. */
  async update(user: User, id: string, { message, services: changed, resolve }: NoticeUpdateDto) {
    await this.db.transaction(async (tx) => {
      // One update at a time: two people can't both end it.
      const [notice] = await tx
        .select()
        .from(statusNotices)
        .where(and(eq(statusNotices.id, id), inOrg(statusNotices.orgId)))
        .for('update');
      if (!notice) throw new NotFoundException('Notice not found');
      if (notice.resolvedAt) throw new ConflictException('This notice is already resolved. Post a new one');
      const on = await tx.select().from(noticeServices).where(eq(noticeServices.noticeId, id));
      const added = changed.filter((c) => !on.some((o) => o.serviceId === c.serviceId));
      if (added.length) await this.known(added.map((m) => m.serviceId));
      const before = await this.statuses(tx, [...on, ...added].map((s) => s.serviceId));
      if (added.length) await tx.insert(noticeServices).values(added.map(({ serviceId, status }) => ({ noticeId: id, serviceId, status, peak: status })));
      for (const { serviceId, status } of changed) {
        const was = on.find((o) => o.serviceId === serviceId);
        if (was && was.status !== status)
          await tx
            .update(noticeServices)
            .set({ status, peak: worst([was.peak, status]) })
            .where(and(eq(noticeServices.noticeId, id), eq(noticeServices.serviceId, serviceId)));
      }
      if (resolve) await tx.update(statusNotices).set({ resolvedAt: new Date() }).where(eq(statusNotices.id, id));
      await this.say(tx, user, notice, message, before);
      await this.audit(tx, 'status_notice', id, user.id, resolve ? 'resolved' : 'update_added', {});
    });
    return this.findNotice(user, id);
  }

  /** "This is my problem too": joins the notice's incident instead of raising another. */
  async affectsMe(user: User, id: string) {
    const notice = await this.row(id);
    if (notice.resolvedAt) throw new ConflictException('This notice is resolved. If it still doesn’t work for you, raise a ticket');
    const ticket = notice.ticketId ? await this.tickets.row(notice.ticketId) : null;
    if (!ticket || OVER.includes(ticket.status)) throw new BadRequestException('This notice has no open incident to join. Raise a ticket instead');
    if (ticket.requesterId !== user.id) await this.affected.affect(ticket, user, user.id);
    return this.findNotice(user, id);
  }

  // ---------------------------------------------------------------- helpers

  /** Adds an update's text, and tells subscribers of the services whose status it changed. */
  private async say(tx: Tx, user: User, notice: Notice, body: string, before: Map<string, ServiceStatus>) {
    const [update] = await tx.insert(noticeUpdates).values({ noticeId: notice.id, body, authorId: user.id }).returning({ id: noticeUpdates.id });
    const after = await this.statuses(tx, [...before.keys()]);
    const changed = [...after].filter(([id, status]) => before.get(id) !== status).map(([serviceId, status]) => ({ serviceId, status }));
    if (changed.length) await this.notifications.notify(tx, { type: 'service_status', noticeId: notice.id, updateId: update.id, actorId: user.id, changed });
  }

  /** How these services are now: the worst each open notice says. */
  private async statuses(tx: Pick<Db, 'select'>, ids: string[]) {
    const map = new Map<string, ServiceStatus>(ids.map((id) => [id, 'operational']));
    if (!ids.length) return map;
    const rows = await tx
      .select({ id: noticeServices.serviceId, status: sql<ServiceStatus>`max(${noticeServices.status})` })
      .from(noticeServices)
      .innerJoin(statusNotices, eq(statusNotices.id, noticeServices.noticeId))
      .where(and(inArray(noticeServices.serviceId, ids), isNull(statusNotices.resolvedAt)))
      .groupBy(noticeServices.serviceId);
    for (const r of rows) map.set(r.id, r.status);
    return map;
  }

  private async describe(user: User, where: SQL, page?: { limit: number; offset: number }) {
    const rows = await this.db
      .select()
      .from(statusNotices)
      .where(and(inOrg(statusNotices.orgId), where))
      .orderBy(desc(statusNotices.startedAt), desc(statusNotices.id))
      .limit(page?.limit ?? 200)
      .offset(page?.offset ?? 0);
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const ticketIds = [...new Set(rows.flatMap((r) => (r.ticketId ? [r.ticketId] : [])))];
    const staff = isStaff(user);
    const [on, updates, incidents, visible] = await Promise.all([
      this.db
        .select({ noticeId: noticeServices.noticeId, id: services.id, name: services.name, status: noticeServices.status, peak: noticeServices.peak })
        .from(noticeServices)
        .innerJoin(services, eq(services.id, noticeServices.serviceId))
        .where(inArray(noticeServices.noticeId, ids))
        .orderBy(asc(services.position), asc(sql`lower(${services.name})`)),
      this.db
        .select({ noticeId: noticeUpdates.noticeId, id: noticeUpdates.id, body: noticeUpdates.body, createdAt: noticeUpdates.createdAt, author: users.name })
        .from(noticeUpdates)
        .leftJoin(users, eq(users.id, noticeUpdates.authorId))
        .where(inArray(noticeUpdates.noticeId, ids))
        .orderBy(desc(noticeUpdates.createdAt)),
      Promise.all(ticketIds.map((id) => this.tickets.row(id))),
      this.readable(user, ticketIds),
    ]);
    return rows.map((n) => {
      const incident = incidents.find((t) => t.id === n.ticketId);
      const joined = !!incident && (incident.requesterId === user.id || incident.affectedIds.includes(user.id));
      return {
        id: n.id,
        title: n.title,
        startedAt: n.startedAt,
        resolvedAt: n.resolvedAt,
        services: on.filter((s) => s.noticeId === n.id).map(({ noticeId: _n, ...s }) => s),
        // Who wrote what is the desk's business.
        updates: updates.filter((u) => u.noticeId === n.id).map(({ noticeId: _n, author, ...u }) => ({ ...u, author: staff ? author : null })),
        /** Its incident, for people who may open it. */
        incident: incident && visible.has(incident.id) ? { number: incident.number, title: incident.title } : null,
        joined,
        canJoin: !!incident && !joined && !n.resolvedAt && !OVER.includes(incident.status),
      };
    });
  }

  /** Those of these tickets this person may read. */
  private async readable(user: User, ids: string[]) {
    const filter = ids.length ? await this.access.ticketReadFilter(user) : null;
    if (!filter) return new Set<string>();
    const rows = await this.db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(inArray(tickets.id, ids), filter));
    return new Set(rows.map((r) => r.id));
  }

  private async row(id: string) {
    const notice = await this.db.query.statusNotices.findFirst({ where: and(eq(statusNotices.id, id), inOrg(statusNotices.orgId)) });
    if (!notice) throw new NotFoundException('Notice not found');
    return notice;
  }

  private async known(ids: string[]) {
    const rows = await this.db
      .select({ id: services.id })
      .from(services)
      .where(and(inArray(services.id, ids), inOrg(services.orgId), eq(services.active, true)));
    if (rows.length !== new Set(ids).size) throw new BadRequestException('Service not found');
  }

  /** The incident to link: people who join it can read it, so only someone who may change it links it. */
  private async incident(user: User, number: string) {
    const ticket = await this.tickets.row((await this.tickets.findOne(user, number)).id);
    if (ticket.type !== 'incident') throw new BadRequestException(`${ticket.number} isn’t an incident`);
    if (!(await this.access.canTicket(user, 'write', ticket))) throw new ForbiddenException(`You can’t change ${ticket.number}`);
    if (OVER.includes(ticket.status)) throw new BadRequestException(`${ticket.number} is ${ticket.status}`);
    return ticket.id;
  }

  private audit(tx: Pick<Db, 'insert'>, entityType: string, entityId: string, actorId: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType, entityId, actorId, action, changes });
  }
}
