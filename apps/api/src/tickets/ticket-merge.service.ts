import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import type { Db } from '../database/db.js';
import { approvals, attachments, auditLog, statusNotices, subtasks, ticketAffected, ticketComments, ticketLinks, ticketMerges, tickets, users } from '../database/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SlaService } from '../sla/sla.service.js';
import { OPEN_SUBTASK } from '../subtasks/subtask-workflow.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { isCustomer, isStaff, type User } from '../users/user.js';
import { TicketsService } from './tickets.service.js';
import { EDITABLE } from './workflow.js';

type Row = Awaited<ReturnType<TicketsService['row']>>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
const OVER = ['closed', 'rejected'];

/**
 * Merging duplicates, and the people a ticket affects besides whoever raised it. Affected people
 * read the ticket, reply on it and hear how it goes, as its requester does.
 */
@Injectable()
export class TicketMergeService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly tickets: TicketsService,
    private readonly access: AccessService,
    private readonly slaService: SlaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Closes `ref` as a duplicate of `into`, which takes over its conversation, people and work. */
  async merge(user: User, ref: string, into: string) {
    const duplicate = await this.mayChange(user, ref);
    const survivor = await this.mayChange(user, into);
    if (duplicate.id === survivor.id) throw new BadRequestException('A ticket can’t be merged into itself');
    if (duplicate.type !== survivor.type) throw new BadRequestException('Merge an incident into an incident, and a request into a request');
    const [merged] = await this.db.select().from(ticketMerges).where(eq(ticketMerges.duplicateId, survivor.id));
    if (merged?.survivorId === duplicate.id) throw new BadRequestException(`${survivor.number} is already a duplicate of ${duplicate.number}`);
    if (OVER.includes(survivor.status)) throw new BadRequestException(`${survivor.number} is ${survivor.status}, so nothing can be merged into it`);
    if (OVER.includes(duplicate.status)) throw new BadRequestException(`${duplicate.number} is already ${duplicate.status}`);
    await this.keepApart(duplicate, survivor);
    if (!EDITABLE.includes(survivor.status) && (await this.hasOpenWork(duplicate.id)))
      throw new BadRequestException(`${duplicate.number} still has open subtasks or child tickets, and ${survivor.number} is no longer being worked`);

    const now = new Date();
    await this.db.transaction(async (tx) => {
      // Both in one order, so two merges the opposite way round can't both go through.
      const locked = await tx
        .select({ id: tickets.id, status: tickets.status })
        .from(tickets)
        .where(inArray(tickets.id, [duplicate.id, survivor.id]))
        .orderBy(asc(tickets.id))
        .for('update');
      for (const t of [duplicate, survivor])
        if (locked.find((l) => l.id === t.id)?.status !== t.status) throw new ConflictException('One of the tickets changed meanwhile; reload and try again');

      await tx
        .update(tickets)
        .set({ status: 'closed', closedAt: now, onHoldReason: null, resolutionNote: `Duplicate of ${survivor.number}` })
        .where(eq(tickets.id, duplicate.id));
      await this.slaService.stopAll(tx, duplicate.id, now);
      await tx
        .update(approvals)
        .set({ state: 'skipped' })
        .where(and(eq(approvals.ticketId, duplicate.id), eq(approvals.state, 'pending')));

      await this.repoint(tx, user, duplicate, survivor);
      await tx.insert(ticketMerges).values({ duplicateId: duplicate.id, survivorId: survivor.id, mergedById: user.id });
      await this.copyConversation(tx, duplicate, survivor.id);
      await this.copyPeople(tx, user, duplicate, survivor);
      await this.moveSubtasks(tx, user, duplicate, survivor);
      await this.moveChildren(tx, user, duplicate, survivor);
      // People on the status page join the ticket that carries on.
      await tx.update(statusNotices).set({ ticketId: survivor.id }).where(eq(statusNotices.ticketId, duplicate.id));

      await this.tickets.audit(tx, duplicate.id, user.id, 'merged_into', {
        status: { from: duplicate.status, to: 'closed' },
        survivor: { from: null, to: survivor.number },
      });
      await this.tickets.audit(tx, survivor.id, user.id, 'merged', { duplicate: { from: null, to: duplicate.number } });
      await this.notifications.notify(tx, { type: 'merged', ticketId: survivor.id, actorId: user.id, duplicateId: duplicate.id });
    });
    return this.tickets.findOne(user, survivor.id);
  }

  /**
   * Merging shows each side the other's conversation. When a customer can see either ticket, both must
   * have been raised at the same company: never another customer's words, nor the workspace's own.
   */
  private async keepApart(duplicate: Row, survivor: Row) {
    const [a, b] = await this.access.customersOn([duplicate.id, survivor.id]);
    if (!a.seen && !b.seen) return;
    if (a.requesterId === b.requesterId) return;
    if (a.companyId && a.companyId === b.companyId && a.fromCompany && b.fromCompany) return;
    throw new BadRequestException(`A customer can see one of these tickets, and merging would show them the other’s conversation. Only tickets raised at the same company can be merged. Answer ${duplicate.number} on its own.`);
  }

  /** Tickets merged into the duplicate earlier follow it, so every duplicate points at a live ticket. */
  private async repoint(tx: Tx, user: User, duplicate: Row, survivor: Row) {
    const earlier = await tx.update(ticketMerges).set({ survivorId: survivor.id }).where(eq(ticketMerges.survivorId, duplicate.id)).returning({ id: ticketMerges.duplicateId });
    for (const { id } of earlier) {
      await tx.update(tickets).set({ resolutionNote: `Duplicate of ${survivor.number}` }).where(eq(tickets.id, id));
      await this.tickets.audit(tx, id, user.id, 'merged_into', { survivor: { from: duplicate.number, to: survivor.number } });
    }
  }

  /** Replies, work notes and files, with their authors and dates, marked with where they came from. */
  private async copyConversation(tx: Tx, duplicate: Row, to: string) {
    const from = duplicate.id;
    // What they wrote when they raised it comes first, as their message.
    if (duplicate.description.trim()) await tx.insert(ticketComments).values({ ticketId: to, authorId: duplicate.requesterId, body: duplicate.description, internal: false, mergedFromId: from, createdAt: duplicate.createdAt });
    const comments = await tx.select().from(ticketComments).where(eq(ticketComments.ticketId, from)).orderBy(asc(ticketComments.createdAt));
    const copies = new Map<string, string>();
    for (const { id, ticketId: _t, mergedFromId, ...comment } of comments) {
      const [copy] = await tx
        .insert(ticketComments)
        .values({ ...comment, ticketId: to, mergedFromId: mergedFromId ?? from })
        .returning({ id: ticketComments.id });
      copies.set(id, copy.id);
    }
    const files = await tx.select().from(attachments).where(eq(attachments.ticketId, from));
    if (files.length)
      // The stored file is shared: files on closed tickets are never deleted on their own.
      await tx.insert(attachments).values(files.map(({ id: _i, commentId, ...file }) => ({ ...file, ticketId: to, commentId: commentId && copies.get(commentId) })));
  }

  private async copyPeople(tx: Tx, user: User, duplicate: Row, survivor: Row) {
    const people = new Set([duplicate.requesterId, ...duplicate.affectedIds]);
    people.delete(survivor.requesterId);
    if (people.size)
      await tx
        .insert(ticketAffected)
        .values([...people].map((userId) => ({ ticketId: survivor.id, userId, addedById: user.id })))
        .onConflictDoNothing();
  }

  private async moveSubtasks(tx: Tx, user: User, duplicate: Row, survivor: Row) {
    const moved = await tx.update(subtasks).set({ parentId: survivor.id }).where(eq(subtasks.parentId, duplicate.id)).returning({ id: subtasks.id });
    if (moved.length)
      await tx.insert(auditLog).values(
        moved.map(({ id }) => ({
          orgId: orgId(),
          entityType: 'subtask',
          entityId: id,
          actorId: user.id,
          action: 'parent_changed',
          changes: { parent: { from: duplicate.number, to: survivor.number } },
        })),
      );
  }

  private async moveChildren(tx: Tx, user: User, duplicate: Row, survivor: Row) {
    // When the duplicate sits above the survivor, taking its children would make a ring: the survivor comes off its parent first.
    const { rows } = await tx.execute<{ id: string }>(sql`
      with recursive up(id) as (
        select parent_id from ticket_links where child_id = ${survivor.id}::uuid
        union
        select l.parent_id from ticket_links l join up on l.child_id = up.id
      )
      select id from up where id = ${duplicate.id}::uuid`);
    if (rows.length) {
      const [link] = await tx
        .delete(ticketLinks)
        .where(eq(ticketLinks.childId, survivor.id))
        .returning({ parentId: ticketLinks.parentId });
      const parent = link.parentId === duplicate.id ? duplicate : await this.tickets.row(link.parentId);
      await this.tickets.audit(tx, survivor.id, user.id, 'parent_removed', { parent: { from: parent.number, to: null } });
    }
    const moved = await tx
      .update(ticketLinks)
      .set({ parentId: survivor.id, createdById: user.id })
      .where(eq(ticketLinks.parentId, duplicate.id))
      .returning({ id: ticketLinks.childId });
    for (const { id } of moved) {
      const [child] = await tx.select({ number: tickets.number }).from(tickets).where(eq(tickets.id, id));
      await this.tickets.audit(tx, id, user.id, 'parent_set', { parent: { from: duplicate.number, to: survivor.number } });
      await this.tickets.audit(tx, survivor.id, user.id, 'child_added', { child: { from: null, to: child.number } });
    }
  }

  private async hasOpenWork(ticketId: string) {
    if ((await this.tickets.openChildren(ticketId)).length) return true;
    const [open] = await this.db
      .select({ id: subtasks.id })
      .from(subtasks)
      .where(and(eq(subtasks.parentId, ticketId), inArray(subtasks.status, [...OPEN_SUBTASK])))
      .limit(1);
    return !!open;
  }

  /** The desk merges: staff who may change the ticket. 404 when they can't see it. */
  private async mayChange(user: User, ref: string) {
    const ticket = await this.tickets.row((await this.tickets.findOne(user, ref)).id);
    if (!isStaff(user) || !(await this.access.canTicket(user, 'write', ticket))) throw new ForbiddenException(`You can’t change ${ticket.number}`);
    return ticket;
  }

  // ---------------------------------------------------------------- affected people

  async addAffected(user: User, ref: string, userId: string) {
    const ticket = await this.open(user, ref);
    const person = await this.db.query.users.findFirst({ where: and(eq(users.id, userId), inOrg(users.orgId)), columns: { id: true, name: true, active: true, roles: true } });
    if (!person?.active) throw new BadRequestException('Person not found');
    if (person.id === ticket.requesterId) throw new BadRequestException(`${person.name} raised this ticket`);
    if (isCustomer(person)) {
      const company = await this.access.companyOfCustomer(person.id);
      if (!company || company !== ticket.companyId) throw new BadRequestException(`${person.name} is a customer, and this ticket isn’t their company’s`);
    }
    await this.affect(ticket, person, user.id);
    return this.tickets.findOne(user, ticket.id);
  }

  async removeAffected(user: User, ref: string, userId: string) {
    const ticket = await this.open(user, ref);
    await this.db.transaction(async (tx) => {
      const [gone] = await tx
        .delete(ticketAffected)
        .where(and(eq(ticketAffected.ticketId, ticket.id), eq(ticketAffected.userId, userId)))
        .returning();
      if (!gone) throw new ConflictException('That person isn’t on this ticket any more');
      const [person] = await tx.select({ name: users.name }).from(users).where(eq(users.id, userId));
      await this.tickets.audit(tx, ticket.id, user.id, 'affected_removed', { person: { from: person.name, to: null } });
    });
    return this.tickets.findOne(user, ticket.id);
  }

  /** Adds someone to a ticket: true when they weren't on it yet. The caller checks who may. */
  async affect(ticket: { id: string }, person: { id: string; name: string }, actorId: string) {
    return this.db.transaction(async (tx) => {
      const added = await tx
        .insert(ticketAffected)
        .values({ ticketId: ticket.id, userId: person.id, addedById: actorId })
        .onConflictDoNothing()
        .returning({ id: ticketAffected.userId });
      if (added.length) await this.tickets.audit(tx, ticket.id, actorId, 'affected_added', { person: { from: null, to: person.name } });
      return added.length > 0;
    });
  }

  private async open(user: User, ref: string) {
    const ticket = await this.mayChange(user, ref);
    if (OVER.includes(ticket.status)) throw new BadRequestException(`${ticket.number} is ${ticket.status}`);
    return ticket;
  }
}
