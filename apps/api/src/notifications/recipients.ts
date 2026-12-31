import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { changes, groupMembers, groups, serviceSubscriptions, ticketAffected, ticketComments, tickets, users } from '../database/schema.js';
import { AccessService } from '../access/access.service.js';
import { isStaff } from '../users/user.js';
import type { ChangeEvent, NotificationEvent, StatusEvent, TicketEvent } from './notification-events.js';

interface Audience {
  ids: (string | null)[];
  /** Never told of their own change. */
  actor: string | null;
}
const NOBODY: Audience = { ids: [], actor: null };

/** Who an event is emailed to: active users, never the person who made the change. */
@Injectable()
export class Recipients {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
  ) {}

  async for(event: NotificationEvent): Promise<string[]> {
    const { ids, actor } = 'ticketId' in event ? await this.forTicket(event) : 'changeId' in event ? await this.forChange(event) : 'noticeId' in event ? await this.forService(event) : { ids: 'hrId' in event || 'reportId' in event ? event.userIds : ['notificationId' in event ? event.userId : event.ownerId], actor: null };
    const wanted = [...new Set(ids.filter((id): id is string => !!id && id !== actor))];
    if (!wanted.length) return [];
    const active = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, wanted), eq(users.active, true)));
    return active.map((u) => u.id);
  }

  private async forChange(event: ChangeEvent): Promise<Audience> {
    if (event.type === 'change_approval_needed') return { ids: [event.approverId], actor: null };
    if (event.type === 'change_assigned') return { ids: event.assigneeId ? [event.assigneeId] : event.groupId ? await this.members(event.groupId, 'changes') : [], actor: event.actorId };
    const change = await this.db.query.changes.findFirst({ where: eq(changes.id, event.changeId), columns: { createdById: true, assigneeId: true } });
    return { ids: change ? [change.createdById, change.assigneeId] : [], actor: event.actorId };
  }

  private async forService(event: StatusEvent): Promise<Audience> {
    const subscribers = async (changed: { serviceId: string }[] | undefined, customers: boolean) =>
      changed?.length
        ? this.db
            .select({ id: serviceSubscriptions.userId })
            .from(serviceSubscriptions)
            .innerJoin(users, eq(users.id, serviceSubscriptions.userId))
            .where(
              and(
                inArray(
                  serviceSubscriptions.serviceId,
                  changed.map((c) => c.serviceId),
                ),
                sql`('customer' = any(${users.roles})) = ${customers}`,
              ),
            )
        : [];
    const rows = [...(await subscribers(event.changed, false)), ...(await subscribers(event.forCustomers, true))];
    return { ids: rows.map((r) => r.id), actor: event.actorId };
  }

  private async forTicket(event: TicketEvent): Promise<Audience> {
    const ticket = await this.db.query.tickets.findFirst({ where: eq(tickets.id, event.ticketId) });
    if (!ticket) return NOBODY;
    let ids: (string | null)[] = [];
    let actor: string | null = null;
    switch (event.type) {
      case 'created':
        ids = [ticket.requesterId];
        break;
      case 'assigned':
        actor = event.actorId;
        // A person, else everyone in the group's queue.
        ids = event.assigneeId ? [event.assigneeId] : event.groupId ? await this.queue(event.groupId, ticket.orgId) : [];
        break;
      case 'unrouted':
        actor = event.actorId;
        ids = await this.triage(ticket.orgId);
        break;
      case 'approval_needed':
        ids = [event.approverId];
        break;
      case 'reply': {
        actor = event.actorId;
        const comment = await this.db.query.ticketComments.findFirst({ where: eq(ticketComments.id, event.commentId) });
        if (!comment || comment.internal) return NOBODY;
        // The desk's reply goes to the requester and anyone else affected; theirs to whoever is working on it.
        const affected = await this.affected(ticket.id);
        ids = event.actorId === ticket.requesterId || affected.includes(event.actorId) ? [ticket.assigneeId] : [ticket.requesterId, ...affected];
        break;
      }
      case 'status':
        actor = event.actorId;
        ids = [ticket.requesterId, ...(event.to === 'resolved' || event.to === 'closed' ? await this.affected(ticket.id) : [])];
        break;
      case 'cancelled':
        actor = event.actorId;
        ids = [...event.workingIds, ...(await this.affected(ticket.id))];
        break;
      case 'merged': {
        actor = event.actorId;
        const duplicate = await this.db.query.tickets.findFirst({ where: eq(tickets.id, event.duplicateId), columns: { requesterId: true } });
        ids = [duplicate?.requesterId ?? null];
        break;
      }
      case 'sla': {
        const group = ticket.assignedGroupId ? await this.db.query.groups.findFirst({ where: eq(groups.id, ticket.assignedGroupId) }) : undefined;
        // With no group, or one nobody manages, whoever sorts new tickets hears of it.
        ids = group?.managerId ? [group.managerId] : await this.triage(ticket.orgId);
        break;
      }
    }
    return { ids, actor };
  }

  private async affected(ticketId: string) {
    const rows = await this.db.select({ id: ticketAffected.userId }).from(ticketAffected).where(eq(ticketAffected.ticketId, ticketId));
    return rows.map((r) => r.id);
  }

  /** Who a ticket in this group's queue is for: those who work it, else its manager, else whoever sorts new tickets. */
  private async queue(groupId: string, org: string) {
    const working = await this.members(groupId, 'tickets');
    if (working.length) return working;
    const [group] = await this.db
      .select({ managerId: groups.managerId })
      .from(groups)
      .innerJoin(users, and(eq(users.id, groups.managerId), eq(users.active, true)))
      .where(eq(groups.id, groupId));
    return group ? [group.managerId] : this.triage(org);
  }

  /** The triage group's people; with nobody in it who works tickets, the managers and admins. */
  private async triage(org: string) {
    const [group] = await this.db.select({ id: groups.id }).from(groups).where(and(eq(groups.orgId, org), eq(groups.triage, true)));
    const sorting = group ? await this.members(group.id, 'tickets') : [];
    if (sorting.length) return sorting;
    const rows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.orgId, org), eq(users.active, true), sql`('manager' = any(${users.roles}) or 'admin' = any(${users.roles}))`));
    return rows.map((r) => r.id);
  }

  /** Active people in the group who work this kind of record: the others can't open what the email is about. */
  private async members(groupId: string, work: 'tickets' | 'changes') {
    const rows = await this.db
      .select({ id: users.id, orgId: users.orgId, roles: users.roles })
      .from(groupMembers)
      .innerJoin(users, eq(users.id, groupMembers.userId))
      .where(and(eq(groupMembers.groupId, groupId), eq(users.active, true)));
    return rows.filter((r) => (work === 'tickets' ? isStaff(r) : this.access.can(r, 'changes', 'write'))).map((r) => r.id);
  }
}
