import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { ticketLinks } from '../database/schema.js';
import { AccessService } from '../access/access.service.js';
import { isStaff, type User } from '../users/user.js';
import { TicketsService } from './tickets.service.js';
import { EDITABLE } from './workflow.js';

type Ticket = Awaited<ReturnType<TicketsService['row']>>;

/**
 * Parent and child tickets. A ticket has at most one parent and any number of children; a
 * ticket can't be its own ancestor. Linking or unlinking takes reading both tickets and being
 * able to change one of them while it is being worked; the desk links them (staff only). Both tickets' records note the change.
 */
@Injectable()
export class TicketLinksService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly tickets: TicketsService,
    private readonly access: AccessService,
  ) {}

  /** Both tickets as this person sees them (404 when either isn't visible), and their rows. */
  private async pair(user: User, childRef: string, parentRef: string) {
    const [child, parent] = await Promise.all([this.tickets.findOne(user, childRef), this.tickets.findOne(user, parentRef)]);
    const [childRow, parentRow] = await Promise.all([this.tickets.row(child.id), this.tickets.row(parent.id)]);
    if (!(await this.mayChange(user, childRow)) && !(await this.mayChange(user, parentRow)))
      throw new ForbiddenException('You can’t change either ticket');
    return { child: childRow, parent: parentRow };
  }

  /** The desk links tickets: staff who may change the ticket, while it is being worked. */
  private async mayChange(user: User, ticket: Ticket) {
    return isStaff(user) && EDITABLE.includes(ticket.status) && (await this.access.canTicket(user, 'write', ticket));
  }

  /** Makes `parentRef` the parent of `childRef`, replacing any parent it had. */
  async setParent(user: User, childRef: string, parentRef: string) {
    const { child, parent } = await this.pair(user, childRef, parentRef);
    if (child.id === parent.id) throw new BadRequestException('A ticket can’t be its own parent');
    if (!EDITABLE.includes(parent.status)) throw new BadRequestException(`${parent.number} is no longer being worked, so it can’t take a child`);
    // The new parent, or anything above it, must not be the child itself.
    const { rows } = await this.db.execute<{ id: string }>(sql`
      with recursive up(id) as (
        select ${parent.id}::uuid
        union
        select l.parent_id from ticket_links l join up on l.child_id = up.id
      )
      select id from up where id = ${child.id}::uuid`);
    if (rows.length) throw new BadRequestException(`${child.number} is above ${parent.number} already: a ticket can’t be its own ancestor`);

    const [current] = await this.db.select().from(ticketLinks).where(eq(ticketLinks.childId, child.id));
    if (current?.parentId === parent.id) return this.tickets.findOne(user, child.id);
    const previous = current ? await this.tickets.row(current.parentId) : null;
    await this.db.transaction(async (tx) => {
      await tx
        .insert(ticketLinks)
        .values({ childId: child.id, parentId: parent.id, createdById: user.id })
        .onConflictDoUpdate({ target: ticketLinks.childId, set: { parentId: parent.id, createdById: user.id, createdAt: new Date() } });
      await this.tickets.audit(tx, child.id, user.id, 'parent_set', { parent: { from: previous?.number ?? null, to: parent.number } });
      await this.tickets.audit(tx, parent.id, user.id, 'child_added', { child: { from: null, to: child.number } });
      if (previous) await this.tickets.audit(tx, previous.id, user.id, 'child_removed', { child: { from: child.number, to: null } });
    });
    return this.tickets.findOne(user, child.id);
  }

  /** Takes the child off its parent. */
  async removeParent(user: User, childRef: string) {
    const child = await this.tickets.findOne(user, childRef);
    const [link] = await this.db.select().from(ticketLinks).where(eq(ticketLinks.childId, child.id));
    if (!link) return child;
    await this.unlink(user, child.id, link.parentId);
    return this.tickets.findOne(user, child.id);
  }

  /** Takes one child off this parent. */
  async removeChild(user: User, parentRef: string, childRef: string) {
    const parent = await this.tickets.findOne(user, parentRef);
    const child = await this.tickets.findOne(user, childRef);
    const [link] = await this.db.select().from(ticketLinks).where(eq(ticketLinks.childId, child.id));
    if (!link || link.parentId !== parent.id) throw new ConflictException(`${child.number} isn’t a child of ${parent.number}`);
    await this.unlink(user, child.id, parent.id);
    return this.tickets.findOne(user, parent.id);
  }

  private async unlink(user: User, childId: string, parentId: string) {
    const { child, parent } = await this.pair(user, childId, parentId);
    await this.db.transaction(async (tx) => {
      await tx.delete(ticketLinks).where(eq(ticketLinks.childId, child.id));
      await this.tickets.audit(tx, child.id, user.id, 'parent_removed', { parent: { from: parent.number, to: null } });
      await this.tickets.audit(tx, parent.id, user.id, 'child_removed', { child: { from: child.number, to: null } });
    });
  }
}
