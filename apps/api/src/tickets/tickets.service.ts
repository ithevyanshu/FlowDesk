import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../database/db.js';
import {
  auditLog,
  catalogItems,
  categories,
  groups,
  ticketNumberSeq,
  tickets,
  users,
  type TicketType,
} from '../database/schema.js';
import type { User } from '../users/user.js';
import { TicketPolicy } from './ticket.policy.js';
import type { CreateTicketDto, ListTicketsQuery } from './tickets.schemas.js';

const PREFIX: Record<TicketType, string> = { incident: 'INC', service_request: 'REQ' };
export const formatTicketNumber = (type: TicketType, n: number) => `${PREFIX[type]}${String(n).padStart(7, '0')}`;
const TICKET_NUMBER = /^(INC|REQ)\d{7,}$/i;

const requester = alias(users, 'requester');
const assignee = alias(users, 'assignee');
const createdBy = alias(users, 'created_by');

const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** Escapes LIKE wildcards so a search for "100%" matches literally. */
const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

@Injectable()
export class TicketsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
  ) {}

  async create(user: User, input: CreateTicketDto) {
    const requesterId = input.requesterId ?? user.id;
    if (requesterId !== user.id) {
      await this.authorizationService.authorize(TicketPolicy, 'createOnBehalf', user);
      const target = await this.db.query.users.findFirst({ where: eq(users.id, requesterId) });
      if (!target?.active) throw new BadRequestException('Requester not found');
    }

    let { categoryId, priority } = input;
    if (input.catalogItemId) {
      const item = await this.db.query.catalogItems.findFirst({ where: eq(catalogItems.id, input.catalogItemId) });
      if (!item?.active) throw new BadRequestException('Catalog item not found');
      const missing = item.formFields.filter((f) => f.required && isBlank(input.formData?.[f.key])).map((f) => f.label);
      if (missing.length) throw new BadRequestException(`Required: ${missing.join(', ')}`);
      categoryId ??= item.categoryId ?? undefined;
      // The catalog item's priority applies unless the caller chose one.
      priority ??= item.defaultPriority;
    }
    if (categoryId) {
      const category = await this.db.query.categories.findFirst({ where: eq(categories.id, categoryId) });
      if (!category?.active) throw new BadRequestException('Category not found');
    }

    const id = await this.db.transaction(async (tx) => {
      const { rows } = await tx.execute<{ n: string }>(sql`select nextval(${ticketNumberSeq.seqName}) as n`);
      const n = rows[0].n;
      const [ticket] = await tx
        .insert(tickets)
        .values({
          number: formatTicketNumber(input.type, Number(n)),
          type: input.type,
          title: input.title,
          description: input.description,
          priority: priority ?? 'P3',
          requesterId,
          createdById: user.id,
          categoryId,
          catalogItemId: input.catalogItemId,
          formData: input.formData,
        })
        .returning({ id: tickets.id });
      await tx.insert(auditLog).values({ entityType: 'ticket', entityId: ticket.id, actorId: user.id, action: 'created' });
      return ticket.id;
    });
    return this.findOne(user, id);
  }

  async findAll(user: User, query: ListTicketsQuery) {
    const filters: SQL[] = [];
    if (!(await this.authorizationService.can(TicketPolicy, 'viewAll', user))) {
      // Filter in the query: the policy's `view` rule, expressed in SQL.
      filters.push(or(eq(tickets.requesterId, user.id), eq(tickets.createdById, user.id))!);
    }
    if (query.status?.length) filters.push(inArray(tickets.status, query.status));
    if (query.priority?.length) filters.push(inArray(tickets.priority, query.priority));
    if (query.type) filters.push(eq(tickets.type, query.type));
    if (query.requester) filters.push(eq(tickets.requesterId, query.requester === 'me' ? user.id : query.requester));
    if (query.assignee) filters.push(eq(tickets.assigneeId, query.assignee === 'me' ? user.id : query.assignee));
    if (query.q) filters.push(or(ilike(tickets.number, likeContains(query.q)), ilike(tickets.title, likeContains(query.q)))!);
    const where = and(...filters);

    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: tickets.id,
          number: tickets.number,
          type: tickets.type,
          status: tickets.status,
          priority: tickets.priority,
          title: tickets.title,
          requesterName: requester.name,
          assigneeName: assignee.name,
          groupName: groups.name,
          categoryName: categories.name,
          createdAt: tickets.createdAt,
          updatedAt: tickets.updatedAt,
        })
        .from(tickets)
        .innerJoin(requester, eq(requester.id, tickets.requesterId))
        .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
        .leftJoin(groups, eq(groups.id, tickets.assignedGroupId))
        .leftJoin(categories, eq(categories.id, tickets.categoryId))
        .where(where)
        .orderBy(desc(tickets.createdAt), desc(tickets.number))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(tickets).where(where),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** By id or by number (INC0001001). 404 when missing or not visible, so numbers can't be probed. */
  async findOne(user: User, idOrNumber: string) {
    const [row] = await this.db
      .select({
        ticket: tickets,
        requester: { id: requester.id, name: requester.name, email: requester.email },
        createdBy: { id: createdBy.id, name: createdBy.name },
        assignee: { id: assignee.id, name: assignee.name },
        group: { id: groups.id, name: groups.name },
        category: { id: categories.id, name: categories.name },
        catalogItem: { id: catalogItems.id, name: catalogItems.name, formFields: catalogItems.formFields },
      })
      .from(tickets)
      .innerJoin(requester, eq(requester.id, tickets.requesterId))
      .innerJoin(createdBy, eq(createdBy.id, tickets.createdById))
      .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
      .leftJoin(groups, eq(groups.id, tickets.assignedGroupId))
      .leftJoin(categories, eq(categories.id, tickets.categoryId))
      .leftJoin(catalogItems, eq(catalogItems.id, tickets.catalogItemId))
      .where(
        TICKET_NUMBER.test(idOrNumber)
          ? eq(tickets.number, idOrNumber.toUpperCase())
          : eq(tickets.id, idOrNumber),
      );
    if (!row || !(await this.authorizationService.can(TicketPolicy, 'view', user, row.ticket))) {
      throw new NotFoundException('Ticket not found');
    }
    const { ticket, ...related } = row;
    const { requesterId: _r, createdById: _c, assigneeId: _a, assignedGroupId: _g, categoryId: _cat, catalogItemId: _ci, ...fields } = ticket;
    return { ...fields, ...related };
  }
}
