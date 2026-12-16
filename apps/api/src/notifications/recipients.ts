import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { groupMembers, groups, ticketComments, tickets, users } from '../database/schema.js';
import type { NotificationEvent } from './notification-events.js';

/** Who an event is emailed to: active users, never the person who made the change. */
@Injectable()
export class Recipients {
  constructor(@InjectDrizzle() private readonly db: Db) {}

  async for(event: NotificationEvent): Promise<string[]> {
    const ticket = await this.db.query.tickets.findFirst({ where: eq(tickets.id, event.ticketId) });
    if (!ticket) return [];
    let ids: (string | null)[] = [];
    let actor: string | null = null;
    switch (event.type) {
      case 'created':
        ids = [ticket.requesterId];
        break;
      case 'assigned':
        actor = event.actorId;
        // A person, else everyone in the group's queue.
        ids = event.assigneeId ? [event.assigneeId] : event.groupId ? await this.members(event.groupId) : [];
        break;
      case 'approval_needed':
        ids = [event.approverId];
        break;
      case 'reply': {
        actor = event.actorId;
        const comment = await this.db.query.ticketComments.findFirst({ where: eq(ticketComments.id, event.commentId) });
        if (!comment || comment.internal) return [];
        // The desk's reply goes to the requester; the requester's to whoever is working on it.
        ids = event.actorId === ticket.requesterId ? [ticket.assigneeId] : [ticket.requesterId];
        break;
      }
      case 'status':
        actor = event.actorId;
        ids = [ticket.requesterId];
        break;
      case 'sla': {
        if (!ticket.assignedGroupId) return [];
        const group = await this.db.query.groups.findFirst({ where: eq(groups.id, ticket.assignedGroupId) });
        ids = [group?.managerId ?? null];
        break;
      }
    }
    const wanted = [...new Set(ids.filter((id): id is string => !!id && id !== actor))];
    if (!wanted.length) return [];
    const active = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, wanted), eq(users.active, true)));
    return active.map((u) => u.id);
  }

  private async members(groupId: string) {
    const rows = await this.db.select({ id: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, groupId));
    return rows.map((r) => r.id);
  }
}
