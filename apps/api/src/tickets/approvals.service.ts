import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, isNotNull, ne, notExists, lt, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../database/db.js';
import { approvals, auditLog, catalogItems, changes, groups, tickets, users } from '../database/schema.js';
import { RoutingService } from '../routing/routing.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SlaService } from '../sla/sla.service.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';
import { ApprovalSteps } from './approval-steps.js';
import type { DecisionDto } from './approvals.schemas.js';
import { TicketPolicy } from './ticket.policy.js';
import { TicketsService } from './tickets.service.js';

const requester = alias(users, 'requester');
const earlier = alias(approvals, 'earlier');

/** Approval chains on service requests: one decision per step, in order. */
@Injectable()
export class ApprovalsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly ticketsService: TicketsService,
    private readonly routingService: RoutingService,
    private readonly slaService: SlaService,
    private readonly notifications: NotificationsService,
    private readonly approvalSteps: ApprovalSteps,
  ) {}

  /** Requests and changes waiting for the caller's decision now, the longest wait first. */
  async inbox(user: User) {
    const [requests, waiting] = await Promise.all([this.requestInbox(user), this.changeInbox(user)]);
    return [...requests.map((r) => ({ ...r, change: null })), ...waiting.map((c) => ({ ...c, ticket: null, catalogItem: null }))];
  }

  /** Changes whose board the caller is on: the whole board decides at once. */
  private changeInbox(user: User) {
    return this.db
      .select({
        id: approvals.id,
        step: approvals.step,
        steps: sql<number>`1`,
        waitingSince: sql<string>`${approvals.createdAt}`,
        change: { id: changes.id, number: changes.number, title: changes.title, type: changes.type, plannedStart: changes.plannedStart },
        requester: { id: requester.id, name: requester.name },
      })
      .from(approvals)
      .innerJoin(changes, eq(changes.id, approvals.changeId))
      .innerJoin(requester, eq(requester.id, changes.createdById))
      .where(and(inOrg(changes.orgId), isNotNull(approvals.changeId), eq(approvals.approverId, user.id), eq(approvals.state, 'pending'), eq(changes.status, 'authorize')))
      .orderBy(asc(approvals.createdAt));
  }

  /** Requests whose next step is the caller's. */
  private requestInbox(user: User) {
    return this.db
      .select({
        id: approvals.id,
        step: approvals.step,
        steps: sql<number>`(select count(*)::int from ${approvals} a where a.ticket_id = ${approvals.ticketId})`,
        // When it became their turn: the previous step's decision, or the request itself.
        waitingSince: sql<string>`coalesce((select max(a.decided_at) from ${approvals} a where a.ticket_id = ${approvals.ticketId} and a.step < ${approvals.step}), ${approvals.createdAt})`,
        ticket: { id: tickets.id, number: tickets.number, title: tickets.title, priority: tickets.priority, createdAt: tickets.createdAt },
        requester: { id: requester.id, name: requester.name },
        catalogItem: { id: catalogItems.id, name: catalogItems.name },
      })
      .from(approvals)
      .innerJoin(tickets, eq(tickets.id, approvals.ticketId))
      .innerJoin(requester, eq(requester.id, tickets.requesterId))
      .leftJoin(catalogItems, eq(catalogItems.id, tickets.catalogItemId))
      .where(
        and(
          inOrg(tickets.orgId),
          eq(approvals.approverId, user.id),
          ne(tickets.requesterId, user.id),
          ne(tickets.createdById, user.id),
          eq(approvals.state, 'pending'),
          eq(tickets.status, 'pending_approval'),
          // Their turn: no earlier step is still pending.
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(earlier)
              .where(and(eq(earlier.ticketId, approvals.ticketId), lt(earlier.step, approvals.step), eq(earlier.state, 'pending'))),
          ),
        ),
      )
      .orderBy(asc(tickets.createdAt));
  }

  /** The ticket's chain, and whether the caller decides next. */
  async chain(user: User, ref: string) {
    const ticket = await this.ticketFor(user, ref);
    const steps = await this.approvalSteps.list({ ticketId: ticket.id });
    const current = steps.find((s) => s.state === 'pending');
    const canDecide =
      !!current && (await this.authorizationService.can(TicketPolicy, 'decideApproval', user, ticket, { approverId: current.approver.id }));
    return { steps, canDecide };
  }

  /** `approvalId` limits it to that step: an email's link must not decide a later step of the same person. */
  async decide(user: User, ref: string, { decision, comment }: DecisionDto, approvalId?: string) {
    const ticket = await this.ticketFor(user, ref);
    if (ticket.status !== 'pending_approval') throw new ConflictException('This request is not waiting for approval');
    const steps = await this.approvalSteps.list({ ticketId: ticket.id });
    const current = steps.find((s) => s.state === 'pending');
    if (!current) throw new ConflictException('This request is not waiting for approval');
    if (approvalId && current.id !== approvalId) throw new ConflictException('This approval has already been decided');
    if (!(await this.authorizationService.can(TicketPolicy, 'decideApproval', user, ticket, { approverId: current.approver.id }))) {
      if (user.id === ticket.requesterId || user.id === ticket.createdById) throw new ForbiddenException('You raised this request, so someone else approves it');
      throw new ForbiddenException(
        steps.some((s) => s.approver.id === user.id && s.state === 'pending')
          ? `Waiting for ${current.approver.name} to decide first`
          : 'You are not the approver for this step',
      );
    }
    const last = current.step === steps[steps.length - 1].step;
    const now = new Date();

    // Routing reads outside the transaction; only the outcome of an approval needs it.
    const groupId = decision === 'approve' && last ? await this.routingService.routeFor(ticket) : null;
    const group = groupId ? await this.db.query.groups.findFirst({ where: and(eq(groups.id, groupId), inOrg(groups.orgId)) }) : undefined;

    await this.db.transaction(async (tx) => {
      await this.approvalSteps.record(tx, current.id, { decision, comment }, now);
      await this.audit(tx, ticket.id, user.id, decision === 'approve' ? 'approved' : 'rejected', {
        step: { from: null, to: `${current.step} of ${steps.length}` },
        ...(comment && { comment: { from: null, to: comment } }),
      });

      if (decision === 'reject') {
        // Later steps never run.
        await this.approvalSteps.skipPending(tx, { ticketId: ticket.id }, current.step + 1);
        await this.setStatus(tx, ticket.id, { status: 'rejected', closedAt: now });
        await this.audit(tx, ticket.id, user.id, 'status_changed', { status: { from: 'pending_approval', to: 'rejected' } });
        await this.notifications.notify(tx, { type: 'status', ticketId: ticket.id, actorId: user.id, to: 'rejected', note: comment || null });
      } else if (last) {
        // Fully approved: on to fulfilment, routed as any new request would be.
        const to = group ? 'assigned' : 'new';
        await this.setStatus(tx, ticket.id, { status: to, ...(group && { assignedGroupId: group.id }) });
        // Fulfilment starts now, and so do the SLA clocks.
        await this.slaService.start(tx, ticket, now);
        await this.audit(tx, ticket.id, user.id, 'status_changed', { status: { from: 'pending_approval', to } });
        if (group) await this.audit(tx, ticket.id, null, 'routed', { group: { from: null, to: group.name } });
        await this.notifications.notify(
          tx,
          { type: 'status', ticketId: ticket.id, actorId: user.id, to: 'approved', note: null },
          group ? { type: 'assigned', ticketId: ticket.id, actorId: null, groupId: group.id, assigneeId: null } : { type: 'unrouted', ticketId: ticket.id, actorId: user.id },
        );
      } else {
        // The next approver's turn.
        const next = steps.find((s) => s.step > current.step && s.state === 'pending')!;
        await this.notifications.notify(tx, { type: 'approval_needed', ticketId: ticket.id, approverId: next.approver.id });
      }
    });
    return this.chain(user, ticket.id);
  }

  private async setStatus(tx: Pick<Db, 'update'>, ticketId: string, set: Partial<typeof tickets.$inferInsert>) {
    const updated = await tx
      .update(tickets)
      .set(set)
      .where(and(eq(tickets.id, ticketId), eq(tickets.status, 'pending_approval')))
      .returning({ id: tickets.id });
    if (!updated.length) throw new ConflictException('The request changed meanwhile; reload and try again');
  }

  /** The visible ticket row with its chain, or 404. */
  private async ticketFor(user: User, ref: string) {
    const { id } = await this.ticketsService.findOne(user, ref);
    const ticket = await this.db.query.tickets.findFirst({ where: and(eq(tickets.id, id), inOrg(tickets.orgId)) });
    if (!ticket) throw new NotFoundException('Ticket not found');
    const approverIds = (await this.db.select({ id: approvals.approverId }).from(approvals).where(eq(approvals.ticketId, id))).map((a) => a.id);
    return { ...ticket, approverIds };
  }

  private async audit(
    tx: Pick<Db, 'insert'>,
    ticketId: string,
    actorId: string | null,
    action: string,
    changes?: Record<string, { from: unknown; to: unknown }>,
  ) {
    await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'ticket', entityId: ticketId, actorId, action, changes });
  }
}
