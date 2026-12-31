import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { auditLog, subtasks, tickets } from '../database/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SlaService } from '../sla/sla.service.js';
import { OPEN_SUBTASK } from '../subtasks/subtask-workflow.js';
import { orgId } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';
import { ApprovalSteps } from './approval-steps.js';
import type { CancelDto } from './tickets.schemas.js';
import { TicketPolicy } from './ticket.policy.js';
import { TicketsService } from './tickets.service.js';

/**
 * The person who raised a ticket calls it off. An action of its own, not a move to Closed: something
 * that closes tickets (a chat topic, the board) must never cancel one still being worked.
 */
@Injectable()
export class TicketCancelService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly tickets: TicketsService,
    private readonly approvalSteps: ApprovalSteps,
    private readonly slaService: SlaService,
    private readonly notifications: NotificationsService,
  ) {}

  async cancel(user: User, ref: string, { reason }: CancelDto) {
    const ticket = await this.tickets.row((await this.tickets.findOne(user, ref)).id);
    if (ticket.requesterId !== user.id) throw new ForbiddenException('Only the person who raised a ticket can cancel it');
    if (!(await this.authorizationService.can(TicketPolicy, 'cancel', user, ticket)))
      throw new ConflictException(ticket.status === 'resolved' ? 'This ticket is resolved: close it instead' : `You can’t cancel ${ticket.number} now`);
    const now = new Date();
    const approver = ticket.status === 'pending_approval' ? (await this.approvalSteps.list({ ticketId: ticket.id })).find((s) => s.state === 'pending')?.approver.id : undefined;

    await this.db.transaction(async (tx) => {
      // Conditional on the status we checked: of two racing changes, one wins and the other gets a 409.
      const updated = await tx
        .update(tickets)
        .set({ status: 'closed', closedAt: now, onHoldReason: null, resolutionNote: `Cancelled by the requester${reason ? `: ${reason}` : ''}` })
        .where(and(eq(tickets.id, ticket.id), eq(tickets.status, ticket.status)))
        .returning({ assigneeId: tickets.assigneeId });
      if (!updated.length) throw new ConflictException('The ticket changed meanwhile; reload and try again');
      await this.slaService.stopAll(tx, ticket.id, now);
      await this.approvalSteps.skipPending(tx, { ticketId: ticket.id });
      await this.tickets.audit(tx, ticket.id, user.id, 'cancelled', {
        status: { from: ticket.status, to: 'closed' },
        ...(reason && { reason: { from: null, to: reason } }),
      });

      // Nobody should carry on with its parts.
      const open = await tx
        .select({ id: subtasks.id, number: subtasks.number, status: subtasks.status, assigneeId: subtasks.assigneeId })
        .from(subtasks)
        .where(and(eq(subtasks.parentId, ticket.id), inArray(subtasks.status, [...OPEN_SUBTASK])))
        .for('update');
      const why = `${ticket.number} was cancelled by its requester`;
      for (const task of open) {
        await tx.update(subtasks).set({ status: 'cancelled', closeNote: why, closedAt: now, onHoldReason: null }).where(eq(subtasks.id, task.id));
        const status = { from: task.status, to: 'cancelled' };
        await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'subtask', entityId: task.id, actorId: user.id, action: 'status_changed', changes: { status, reason: { from: null, to: why } } });
        await this.tickets.audit(tx, ticket.id, user.id, 'subtask_closed', { subtask: { from: null, to: task.number }, status });
      }

      const working = [updated[0].assigneeId, approver, ...open.map((t) => t.assigneeId)].filter((id): id is string => !!id);
      await this.notifications.notify(tx, { type: 'cancelled', ticketId: ticket.id, actorId: user.id, workingIds: [...new Set(working)], reason: reason || null });
    });
    return this.tickets.findOne(user, ticket.id);
  }
}
