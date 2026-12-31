import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  notInArray,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../database/db.js';
import {
  PRIORITIES,
  TICKET_STATUSES,
  TICKET_TYPES,
  approvals,
  auditLog,
  catalogItems,
  categories,
  companies,
  contacts,
  groups,
  organisations,
  problems,
  subtasks,
  ticketAffected,
  ticketComments,
  ticketLinks,
  ticketMerges,
  tickets,
  ticketSlas,
  timeEntries,
  users,
  type TicketStatus,
  type TicketType,
} from '../database/schema.js';
import { CustomersService, type Customer } from '../crm/customers.service.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { RoutingService } from '../routing/routing.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SlaService, slaState } from '../sla/sla.service.js';
import { isCustomer, isStaff, usesDesk, type User } from '../users/user.js';
import {
  checkCustomerQuery,
  checkCustomerTicket,
  rowForCustomer,
  ticketForCustomer,
} from './customer-view.js';
import { ACTIVE_STATUSES, slaFlagged } from '../sla/sla-flags.js';
import { AccessService } from '../access/access.service.js';
import { FieldsService } from '../fields/fields.service.js';
import { LIST_FIELDS, moreOf, sortsOf, without } from '../fields/list-fields.js';
import { OPEN_SUBTASK } from '../subtasks/subtask-workflow.js';
import { nextNumber } from '../tenancy/numbers.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import {
  customFilterFields,
  filterSql,
  type FilterFields,
} from '../conditions/conditions.js';
import {
  TICKET_FIELDS,
  tableFor,
  TicketPolicy,
  type TicketField,
} from './ticket.policy.js';
import type {
  CreateTicketDto,
  ListTicketsQuery,
  TransitionDto,
  UpdateTicketDto,
} from './tickets.schemas.js';
import {
  availableTransitions,
  checkTransition,
  EDITABLE,
  TRANSITIONS,
} from './workflow.js';

type TicketRow = typeof tickets.$inferSelect;
type Changes = Record<string, { from: unknown; to: unknown }>;

const PREFIX: Record<TicketType, string> = {
  incident: 'INC',
  service_request: 'REQ',
};
export const formatTicketNumber = (type: TicketType, n: number) =>
  `${PREFIX[type]}${String(n).padStart(7, '0')}`;
const TICKET_NUMBER = /^(INC|REQ)\d{7,}$/i;

const requester = alias(users, 'requester');
const assignee = alias(users, 'assignee');
const createdBy = alias(users, 'created_by');

const isBlank = (v: unknown) =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

const NOTE_LABEL = {
  reason: 'reason',
  resolution: 'resolution note',
  comment: 'comment',
} as const;
const checkRequires = (from: TicketRow['status'], to: TicketRow['status']) =>
  TRANSITIONS.find((r) => r.from === from && r.to === to)!.requires!;

/** Escapes LIKE wildcards so a search for "100%" matches literally. */
const likeContains = (text: string) =>
  `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Columns a ticket list sorts by, by the keys the web app's columns use. */
const TICKET_SORTS = {
  number: tickets.number,
  title: tickets.title,
  type: tickets.type,
  category: categories.name,
  priority: tickets.priority,
  status: tickets.status,
  requester: requester.name,
  group: groups.name,
  assignee: assignee.name,
  opened: tickets.createdAt,
  updated: tickets.updatedAt,
  sla: ticketSlas.dueAt,
  slaState: ticketSlas.dueAt,
  sys_id: tickets.id,
} as const;

/** A name looked up by id, as a value a filter compares (works in the list's count query too). */
const nameOf = (
  table: typeof users | typeof groups | typeof categories,
  id: AnyColumn,
) => sql`(select ${table.name} from ${table} where ${table.id} = ${id})`;

/** Fields a ticket list's condition filter offers, by the keys the web app's columns use. */
export const TICKET_FILTERS: FilterFields = {
  number: { kind: 'text', expr: tickets.number },
  title: { kind: 'text', expr: tickets.title },
  description: { kind: 'text', expr: tickets.description },
  type: { kind: 'choice', expr: tickets.type, choices: TICKET_TYPES },
  priority: { kind: 'choice', expr: tickets.priority, choices: PRIORITIES },
  status: { kind: 'choice', expr: tickets.status, choices: TICKET_STATUSES },
  category: { kind: 'text', expr: nameOf(categories, tickets.categoryId) },
  requester: { kind: 'text', expr: nameOf(users, tickets.requesterId) },
  group: { kind: 'text', expr: nameOf(groups, tickets.assignedGroupId) },
  assignee: { kind: 'text', expr: nameOf(users, tickets.assigneeId) },
  opened: { kind: 'date', expr: tickets.createdAt },
  updated: { kind: 'date', expr: tickets.updatedAt },
  resolved: { kind: 'date', expr: tickets.resolvedAt },
};

/** What people who may see companies, and contacts, filter on besides. */
const COMPANY_FILTER: FilterFields = {
  company: {
    kind: 'text',
    expr: sql`(select ${companies.name} from ${companies} where ${companies.id} = ${tickets.companyId})`,
  },
};
const CONTACT_FILTER: FilterFields = {
  contact: {
    kind: 'text',
    expr: sql`(select ${contacts.name} from ${contacts} where ${contacts.id} = ${tickets.contactId})`,
  },
};

/**
 * The ORDER BY for a list: the chosen column (empty values last), then newest first so pages
 * stay stable. An added column (u_...) sorts by its value as text.
 */
export function sortOrder(
  sorts: Record<string, AnyColumn | SQL>,
  custom: AnyColumn,
  query: { sort?: string; dir?: 'asc' | 'desc' },
): SQL | undefined {
  if (!query.sort) return undefined;
  const column =
    sorts[query.sort] ??
    (/^u_[a-z0-9_]+$/.test(query.sort)
      ? sql`(${custom} ->> ${query.sort})`
      : undefined);
  if (!column) return undefined;
  return query.dir === 'desc'
    ? sql`${column} desc nulls last`
    : sql`${column} asc nulls last`;
}

/** History the requester isn't shown: the desk's rules, its subtasks, and who and what else is involved. */
const DESK_ONLY = new Set([
  'rule_ran',
  'subtask_added',
  'subtask_closed',
  'subtask_reopened',
  'affected_added',
  'affected_removed',
  'merged',
  'child_added',
  'child_removed',
  'parent_set',
  'parent_removed',
]);

/** How a write is made: `quiet` skips the emails (imports). */
export interface WriteOptions {
  quiet?: boolean;
}

@Injectable()
export class TicketsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly routingService: RoutingService,
    private readonly catalogService: CatalogService,
    private readonly slaService: SlaService,
    private readonly notifications: NotificationsService,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
    private readonly customers: CustomersService,
  ) {}

  private async anAdminBesides(ids: string[]) {
    return this.db.query.users.findFirst({
      columns: { id: true, name: true },
      where: and(
        inOrg(users.orgId),
        eq(users.active, true),
        notInArray(users.id, ids),
        sql`'admin' = any(${users.roles})`,
      ),
      orderBy: asc(users.createdAt),
    });
  }

  /** `quiet` (imports) writes the ticket without emailing anyone about it. */
  async create(
    user: User,
    input: CreateTicketDto,
    { quiet = false }: WriteOptions = {},
  ) {
    await this.authorizationService.authorize(
      TicketPolicy,
      'create',
      user,
      input.type,
    );
    const outside = isCustomer(user);
    if (outside) checkCustomerTicket(input);
    const requesterId = input.requesterId ?? user.id;
    let requesterRow: Pick<User, 'id' | 'email' | 'roles'> = user;
    if (requesterId !== user.id) {
      await this.authorizationService.authorize(
        TicketPolicy,
        'createOnBehalf',
        user,
        input.type,
      );
      const target = await this.db.query.users.findFirst({
        where: and(eq(users.id, requesterId), inOrg(users.orgId)),
      });
      if (!target?.active) throw new BadRequestException('Requester not found');
      requesterRow = target;
    }
    const customer = await this.customerFor(user, input, requesterRow);

    let { categoryId, priority } = input;
    let chain: { id: string; name: string }[] = [];
    let autoApproved = false;
    if (input.catalogItemId) {
      const item = await this.db.query.catalogItems.findFirst({
        where: and(
          eq(catalogItems.id, input.catalogItemId),
          inOrg(catalogItems.orgId),
        ),
      });
      if (!item?.active || (outside && item.visibility !== 'customers'))
        throw new BadRequestException('Catalog item not found');
      const missing = item.formFields
        .filter((f) => f.required && isBlank(input.formData?.[f.key]))
        .map((f) => f.label);
      if (missing.length)
        throw new BadRequestException(`Required: ${missing.join(', ')}`);
      categoryId ??= item.categoryId ?? undefined;
      // The catalog item's priority applies unless the caller chose one.
      priority ??= item.defaultPriority;
      if (item.requiresApproval) {
        const named = await this.catalogService.activeChain(item.id);
        // No (active) approver set for the item: approved automatically.
        autoApproved = !named.length;
        // Nobody approves what they ask for, or raise for someone else. With no other approver, an admin does.
        const own = [requesterId, user.id];
        chain = named.filter((a) => !own.includes(a.id));
        if (named.length && !chain.length) {
          const admin = await this.anAdminBesides(own);
          if (!admin) throw new BadRequestException('You’re the only one who could approve this request. Ask for another approver on the catalog item first.');
          chain = [admin];
        }
      }
    }
    if (categoryId) {
      const category = await this.db.query.categories.findFirst({
        where: and(eq(categories.id, categoryId), inOrg(categories.orgId)),
      });
      if (!category?.active)
        throw new BadRequestException('Category not found');
    }
    // Customers aren't shown the desk's columns, so they can't be made to fill them in.
    const custom = outside
      ? {}
      : this.fields.prepare(tableFor(input.type), {
          values: {
            title: input.title,
            description: input.description,
            priority: priority ?? 'P3',
            category: categoryId ?? null,
          },
          custom: input.custom,
          state: 'new',
          scope: 'create',
        });

    // Requests with an approval chain wait in Pending approval. Everything else is
    // routed now (New -> Assigned by the system); unrouted tickets wait for triage.
    const waiting = chain.length > 0;
    const groupId = waiting
      ? null
      : await this.routingService.routeFor({
          categoryId,
          catalogItemId: input.catalogItemId,
        });
    const group = groupId
      ? await this.db.query.groups.findFirst({
          where: and(eq(groups.id, groupId), inOrg(groups.orgId)),
        })
      : undefined;

    const now = new Date();
    const id = await this.db.transaction(async (tx) => {
      const n = await nextNumber(tx, 'ticket');
      const [ticket] = await tx
        .insert(tickets)
        .values({
          orgId: orgId(),
          number: formatTicketNumber(input.type, Number(n)),
          type: input.type,
          title: input.title,
          description: input.description,
          priority: priority ?? 'P3',
          requesterId,
          createdById: user.id,
          categoryId,
          catalogItemId: input.catalogItemId,
          companyId: customer.company?.id,
          contactId: customer.contact?.id,
          formData: input.formData,
          custom,
          // The same instant the SLA clocks start from, so targets count from when the ticket was raised.
          createdAt: now,
          ...(waiting && { status: 'pending_approval' as const }),
          ...(group && {
            assignedGroupId: group.id,
            status: 'assigned' as const,
          }),
        })
        .returning({ id: tickets.id });
      await this.audit(tx, ticket.id, user.id, 'created');
      if (customer.company || customer.contact)
        await this.audit(
          tx,
          ticket.id,
          customer.given ? user.id : null,
          'customer_set',
          {
            ...(customer.company && {
              company: { from: null, to: customer.company.name },
            }),
            ...(customer.contact && {
              contact: { from: null, to: customer.contact.id },
            }),
          },
        );
      if (waiting) {
        // A snapshot of the chain: later catalog edits don't change requests in flight.
        await tx.insert(approvals).values(
          chain.map((a, i) => ({
            ticketId: ticket.id,
            approverId: a.id,
            step: i + 1,
          })),
        );
        await this.audit(tx, ticket.id, null, 'approval_requested', {
          status: { from: 'new', to: 'pending_approval' },
          approvers: { from: null, to: chain.map((a) => a.name) },
        });
      }
      if (autoApproved) await this.audit(tx, ticket.id, null, 'auto_approved');
      // SLA clocks run from the moment the ticket is to be worked; requests awaiting approval start when approved.
      if (!waiting)
        await this.slaService.start(
          tx,
          {
            id: ticket.id,
            priority: priority ?? 'P3',
            type: input.type,
            companyId: customer.company?.id ?? null,
          },
          now,
        );
      if (group) {
        await this.audit(tx, ticket.id, null, 'routed', {
          group: { from: null, to: group.name },
          status: { from: 'new', to: 'assigned' },
        });
      }
      if (!quiet)
        await this.notifications.notify(
          tx,
          { type: 'created', ticketId: ticket.id },
          ...(waiting
            ? [
                {
                  type: 'approval_needed' as const,
                  ticketId: ticket.id,
                  approverId: chain[0].id,
                },
              ]
            : []),
          ...(group
            ? [
                {
                  type: 'assigned' as const,
                  ticketId: ticket.id,
                  actorId: null,
                  groupId: group.id,
                  assigneeId: null,
                },
              ]
            : waiting
              ? []
              : [
                  {
                    type: 'unrouted' as const,
                    ticketId: ticket.id,
                    actorId: user.id,
                  },
                ]),
        );
      return ticket.id;
    });
    return this.findOne(user, id);
  }

  /** The customer a new ticket is for: the one staff chose, else the one its requester belongs to. */
  private async customerFor(
    user: User,
    input: CreateTicketDto,
    requester: Pick<User, 'id' | 'email' | 'roles'>,
  ): Promise<Customer & { given: boolean }> {
    if (input.company === undefined && input.contactId === undefined) {
      // The desk's own people raise the workspace's own tickets.
      if (usesDesk(requester))
        return { company: null, contact: null, given: false };
      return { ...(await this.customers.of(requester)), given: false };
    }
    if (!isStaff(user))
      throw new ForbiddenException('You can’t set the customer');
    const set = await this.customers.chosen(user, input, {
      companyId: null,
      contactId: null,
    });
    const [company] = await this.customers.named(
      set.companyId ? [set.companyId] : [],
    );
    const name =
      set.contactId &&
      (await this.customers.contactNames([set.contactId])).get(set.contactId);
    return {
      company: company ?? null,
      contact: set.contactId && name ? { id: set.contactId, name } : null,
      given: true,
    };
  }

  async findAll(user: User, query: ListTicketsQuery) {
    const outside = isCustomer(user);
    if (outside) checkCustomerQuery(query);
    const where = await this.listWhere(user, query);
    const result = await this.page(where, query, this.customers.sees(user), this.listed(user));
    // The status changes this person may make to each ticket, for the task board's lanes.
    return {
      ...result,
      items: result.items.map(({ requesterId, ...item }) => ({
        ...(outside ? (rowForCustomer(item) as unknown as typeof item) : item),
        moves: availableTransitions(user, { status: item.status, requesterId }),
      })),
    };
  }

  /** More fields a list shows the desk. Others see their own tickets, with the usual columns. */
  private listed(user: User): FilterFields {
    if (!usesDesk(user)) return {};
    return this.access.can(user, 'problems', 'read') ? LIST_FIELDS.incidents : without(LIST_FIELDS.incidents, 'problem');
  }

  /**
   * The tickets a list shows, as a filter on `tickets`: the list's filters and the access rules'
   * read conditions. Exports use it too, so they hold exactly what the list shows.
   */
  async listWhere(
    user: User,
    query: Omit<ListTicketsQuery, 'page' | 'pageSize'>,
  ) {
    const filters: SQL[] = [inOrg(tickets.orgId)];
    // The access rules' read conditions, expressed in SQL: incidents and requests are separate tables.
    if (query.type && !this.access.can(user, tableFor(query.type), 'read'))
      throw new ForbiddenException();
    const readable = await this.access.ticketReadFilter(user, query.type);
    filters.push(readable ?? sql`false`);
    if (query.status?.length)
      filters.push(inArray(tickets.status, query.status));
    if (query.priority?.length)
      filters.push(inArray(tickets.priority, query.priority));
    if (query.from) filters.push(gte(tickets.createdAt, query.from));
    if (query.to) filters.push(lt(tickets.createdAt, query.to));
    if (query.sla)
      filters.push(
        inArray(tickets.status, [...ACTIVE_STATUSES]),
        slaFlagged(this.db, query.sla),
      );
    if (query.requester === 'involved')
      filters.push(
        sql`(${tickets.requesterId} = ${user.id} or exists (select 1 from ${ticketAffected} a where a.ticket_id = ${tickets.id} and a.user_id = ${user.id}))`,
      );
    else if (query.requester)
      filters.push(
        eq(
          tickets.requesterId,
          query.requester === 'me' ? user.id : query.requester,
        ),
      );
    if (query.assignee === 'none') filters.push(isNull(tickets.assigneeId));
    else if (query.assignee)
      filters.push(
        eq(
          tickets.assigneeId,
          query.assignee === 'me' ? user.id : query.assignee,
        ),
      );
    if (query.group === 'mine') {
      const mine = await this.routingService.groupIdsOf(user.id);
      filters.push(
        mine.length ? inArray(tickets.assignedGroupId, mine) : sql`false`,
      );
    } else if (query.group) {
      filters.push(eq(tickets.assignedGroupId, query.group));
    }
    if (query.q)
      filters.push(
        or(
          ilike(tickets.number, likeContains(query.q)),
          // With or without its hyphens: Wi-Fi, wifi.
          sql`replace(${tickets.title}, '-', '') ilike ${likeContains(query.q.replaceAll('-', ''))}`,
        )!,
      );
    const sees = this.customers.sees(user);
    if (query.company)
      filters.push(
        eq(
          tickets.companyId,
          (await this.customers.company(user, query.company)).id,
        ),
      );
    if (query.contact) {
      if (!sees.contact) throw new ForbiddenException();
      filters.push(eq(tickets.contactId, query.contact));
    }
    // The condition filter: one table's list also filters on the columns admins added to it.
    const condition = filterSql(query.filter, {
      ...TICKET_FILTERS,
      ...this.listed(user),
      ...(sees.company && COMPANY_FILTER),
      ...(sees.contact && CONTACT_FILTER),
      ...(query.type
        ? customFilterFields(
            this.fields.fields(tableFor(query.type)),
            tickets.custom,
          )
        : {}),
    });
    if (condition) filters.push(condition);
    return and(...filters)!;
  }

  private async page(
    where: SQL,
    query: ListTicketsQuery,
    sees: { company: boolean; contact: boolean },
    listed: FilterFields,
  ) {
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: tickets.id,
          number: tickets.number,
          type: tickets.type,
          status: tickets.status,
          priority: tickets.priority,
          title: tickets.title,
          requesterId: tickets.requesterId,
          requesterName: requester.name,
          assigneeName: assignee.name,
          groupName: groups.name,
          categoryName: categories.name,
          ...(sees.company && { companyName: companies.name }),
          ...(sees.contact && { contactName: contacts.name }),
          custom: tickets.custom,
          createdAt: tickets.createdAt,
          updatedAt: tickets.updatedAt,
          more: moreOf(listed),
          resolutionSla: {
            dueAt: ticketSlas.dueAt,
            warnAt: ticketSlas.warnAt,
            pausedAt: ticketSlas.pausedAt,
            stoppedAt: ticketSlas.stoppedAt,
            breachedAt: ticketSlas.breachedAt,
          },
        })
        .from(tickets)
        .innerJoin(requester, eq(requester.id, tickets.requesterId))
        .leftJoin(
          ticketSlas,
          and(
            eq(ticketSlas.ticketId, tickets.id),
            eq(ticketSlas.kind, 'resolution'),
          ),
        )
        .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
        .leftJoin(groups, eq(groups.id, tickets.assignedGroupId))
        .leftJoin(categories, eq(categories.id, tickets.categoryId))
        .leftJoin(companies, eq(companies.id, tickets.companyId))
        .leftJoin(contacts, eq(contacts.id, tickets.contactId))
        .where(where)
        .orderBy(
          ...[
            sortOrder(
              {
                ...TICKET_SORTS,
                ...sortsOf(listed),
                ...(sees.company && { company: companies.name }),
                ...(sees.contact && { contact: contacts.name }),
              },
              tickets.custom,
              query,
            ),
            desc(tickets.createdAt),
            desc(tickets.number),
          ].filter((o) => !!o),
        )
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(tickets).where(where),
    ]);
    const now = new Date();
    return {
      items: items.map(({ resolutionSla: s, ...item }) => ({
        ...item,
        // The list shows the resolution clock: when it's due and how it stands.
        sla: s?.dueAt
          ? { dueAt: s.dueAt, state: slaState({ ...s, dueAt: s.dueAt }, now) }
          : null,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** By id or by number (INC0001001). 404 when missing or not visible, so numbers can't be probed. */
  async findOne(user: User, idOrNumber: string) {
    const [row] = await this.db
      .select({
        ticket: tickets,
        requester: {
          id: requester.id,
          name: requester.name,
          email: requester.email,
        },
        createdBy: { id: createdBy.id, name: createdBy.name },
        assignee: { id: assignee.id, name: assignee.name },
        group: { id: groups.id, name: groups.name },
        category: { id: categories.id, name: categories.name },
        catalogItem: {
          id: catalogItems.id,
          name: catalogItems.name,
          formFields: catalogItems.formFields,
        },
        company: {
          id: companies.id,
          number: companies.number,
          name: companies.name,
        },
        contact: { id: contacts.id, name: contacts.name },
      })
      .from(tickets)
      .innerJoin(requester, eq(requester.id, tickets.requesterId))
      .innerJoin(createdBy, eq(createdBy.id, tickets.createdById))
      .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
      .leftJoin(groups, eq(groups.id, tickets.assignedGroupId))
      .leftJoin(categories, eq(categories.id, tickets.categoryId))
      .leftJoin(catalogItems, eq(catalogItems.id, tickets.catalogItemId))
      .leftJoin(companies, eq(companies.id, tickets.companyId))
      .leftJoin(contacts, eq(contacts.id, tickets.contactId))
      .where(
        and(
          inOrg(tickets.orgId),
          TICKET_NUMBER.test(idOrNumber)
            ? eq(tickets.number, idOrNumber.toUpperCase())
            : eq(tickets.id, idOrNumber),
        ),
      );
    const involved = row
      ? await this.involved(row.ticket.id)
      : { approverIds: [], affectedIds: [] };
    if (
      !row ||
      !(await this.authorizationService.can(TicketPolicy, 'view', user, {
        ...row.ticket,
        ...involved,
      }))
    ) {
      throw new NotFoundException('Ticket not found');
    }
    const { ticket, company, contact, ...related } = row;
    const sees = this.customers.sees(user);
    const facts = { ...ticket, ...involved };
    const editable = Object.fromEntries(
      await Promise.all(
        TICKET_FIELDS.map(
          async (f) =>
            [
              f,
              await this.authorizationService.can(
                TicketPolicy,
                'updateField',
                user,
                facts,
                f,
              ),
            ] as const,
        ),
      ),
    ) as Record<TicketField, boolean>;
    const {
      requesterId: _r,
      createdById: _c,
      assigneeId: _a,
      assignedGroupId: _g,
      categoryId: _cat,
      catalogItemId: _ci,
      companyId: _co,
      contactId: _ct,
      problemId,
      ...fields
    } = ticket;
    const canCustom = await this.authorizationService.can(
      TicketPolicy,
      'updateCustom',
      user,
      facts,
    );
    const view = {
      ...fields,
      ...related,
      company: sees.company ? company : null,
      contact: sees.contact ? contact : null,
      allowedTransitions: (await this.authorizationService.can(
        TicketPolicy,
        'transition',
        user,
        facts,
      ))
        ? availableTransitions(user, ticket)
        : [],
      canCancel: await this.authorizationService.can(
        TicketPolicy,
        'cancel',
        user,
        facts,
      ),
      canEdit: Object.values(editable).some(Boolean) || canCustom,
      editable: { ...editable, custom: canCustom },
      // Resolving waits for these: numbers only, so they say nothing to people who can't see subtasks.
      openSubtasks: await this.openSubtasks(ticket.id),
      // ...and for time to be logged, where the workspace asks for it: the desk's business only.
      needsTime: isStaff(user) && (await this.needsTime(ticket.id)),
      ...(await this.links(user, ticket.id)),
      ...(await this.merges(user, ticket.id)),
      ...(await this.affected(user, ticket.id)),
      canMerge:
        isStaff(user) &&
        !['closed', 'rejected'].includes(ticket.status) &&
        (await this.access.canTicket(user, 'write', facts)),
      // The problem behind an incident and its workaround, for people who may see problems.
      problem: await this.problem(user, problemId),
      // Linking a parent or child takes changing one of the two tickets: the desk's job.
      canLink:
        isStaff(user) &&
        EDITABLE.includes(ticket.status) &&
        (await this.access.canTicket(user, 'write', facts)),
      canAddSubtask:
        EDITABLE.includes(ticket.status) &&
        this.access.can(user, 'subtasks', 'create') &&
        (await this.access.canTicket(user, 'write', facts)),
      canComment: await this.authorizationService.can(
        TicketPolicy,
        'comment',
        user,
        facts,
      ),
      canAddWorkNote: await this.authorizationService.can(
        TicketPolicy,
        'addWorkNote',
        user,
        facts,
      ),
      slas: await this.slaService.forTicket(ticket.id),
    };
    return isCustomer(user) ? ticketForCustomer(view) : view;
  }

  /** Moves a ticket along the workflow (workflow.ts) and records the change. */
  async transition(user: User, ref: string, { to, note }: TransitionDto) {
    const before = await this.findOne(user, ref);
    const ticket = await this.row(before.id);
    await this.authorizationService.authorize(
      TicketPolicy,
      'transition',
      user,
      ticket,
    );
    const check = checkTransition(user, ticket, to, note);
    if (!check.ok) {
      if (check.reason === 'forbidden')
        throw new ForbiddenException('You cannot make this change');
      if (check.reason === 'note_required')
        throw new BadRequestException(
          `A ${NOTE_LABEL[checkRequires(ticket.status, to)]} is required`,
        );
      throw new BadRequestException(
        `A ticket cannot move from ${ticket.status} to ${to}`,
      );
    }
    if (to === 'resolved') await this.checkReadyToResolve(ticket);
    // The new status's field rules apply on the way in, e.g. a field that must be filled to resolve.
    // Not for customers, who close and reopen their tickets without seeing those fields.
    if (!isCustomer(user))
      this.fields.prepare(tableFor(ticket.type), {
        values: this.values(ticket),
        before: ticket.custom,
        state: to,
        scope: 'update',
      });
    const now = new Date();
    // Only transitions that ask for a note keep one.
    const text = (check.rule.requires && note?.trim()) || null;
    const set: Partial<TicketRow> = { status: to };
    if (to === 'in_progress') {
      if (ticket.status === 'assigned') {
        set.firstRespondedAt = ticket.firstRespondedAt ?? now;
        // The agent takes it, if they belong to its group.
        const inGroup =
          !ticket.assignedGroupId ||
          (await this.routingService.isMember(ticket.assignedGroupId, user.id));
        if (!ticket.assigneeId && isStaff(user) && inGroup)
          set.assigneeId = user.id;
      }
      if (ticket.status === 'on_hold') set.onHoldReason = null;
      if (ticket.status === 'resolved')
        Object.assign(set, { resolvedAt: null, resolutionNote: null });
    }
    if (to === 'on_hold') set.onHoldReason = text;
    if (to === 'resolved')
      Object.assign(set, { resolutionNote: text, resolvedAt: now });
    if (to === 'closed') set.closedAt = now;

    await this.db.transaction(async (tx) => {
      // Conditional on the status we checked: of two racing changes, one wins and the other gets a 409.
      const updated = await tx
        .update(tickets)
        .set(set)
        .where(
          and(eq(tickets.id, ticket.id), eq(tickets.status, ticket.status)),
        )
        .returning({ id: tickets.id });
      if (!updated.length)
        throw new ConflictException(
          'The ticket changed meanwhile; reload and try again',
        );
      if (check.rule.requires === 'comment') {
        const [comment] = await tx
          .insert(ticketComments)
          .values({ ticketId: ticket.id, authorId: user.id, body: text! })
          .returning({ id: ticketComments.id });
        await this.notifications.notify(tx, {
          type: 'reply',
          ticketId: ticket.id,
          actorId: user.id,
          commentId: comment.id,
        });
      }
      if (to === 'resolved' || to === 'closed') {
        await this.notifications.notify(tx, {
          type: 'status',
          ticketId: ticket.id,
          actorId: user.id,
          to,
          note: to === 'resolved' ? text : null,
        });
      }
      if (set.assigneeId) {
        await this.audit(tx, ticket.id, user.id, 'updated', {
          assignee: { from: null, to: user.name },
        });
      }
      await this.moveClocks(tx, ticket, to, set, now);
      await this.audit(tx, ticket.id, user.id, 'status_changed', {
        status: { from: ticket.status, to },
        ...(text &&
          check.rule.requires && {
            [check.rule.requires]: { from: null, to: text },
          }),
      });
    });
    return this.findOne(user, ticket.id);
  }

  /**
   * Resolves an open ticket straight from where it stands, because something else settled it (its
   * problem was resolved). Subtasks, child tickets and field rules hold it up as usual.
   */
  async resolveWith(
    user: User,
    id: string,
    { note, because }: { note: string; because: string },
  ) {
    const ticket = await this.row(id);
    // Said, not refused outright: whoever asked is told which tickets were left, and why.
    if (!isStaff(user) || !(await this.authorizationService.can(TicketPolicy, 'transition', user, ticket)))
      throw new ForbiddenException('Only someone who works this ticket can resolve it');
    if (!EDITABLE.includes(ticket.status))
      throw new BadRequestException(`It is ${ticket.status.replace('_', ' ')}`);
    await this.checkReadyToResolve(ticket);
    const now = new Date();
    const set: Partial<TicketRow> = {
      status: 'resolved',
      resolutionNote: note,
      resolvedAt: now,
      onHoldReason: null,
      firstRespondedAt: ticket.firstRespondedAt ?? now,
    };
    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(tickets)
        .set(set)
        .where(
          and(eq(tickets.id, ticket.id), eq(tickets.status, ticket.status)),
        )
        .returning({ id: tickets.id });
      if (!updated.length)
        throw new ConflictException(
          'The ticket changed meanwhile; reload and try again',
        );
      await this.notifications.notify(tx, {
        type: 'status',
        ticketId: ticket.id,
        actorId: user.id,
        to: 'resolved',
        note,
      });
      await this.moveClocks(tx, ticket, 'resolved', set, now);
      await this.audit(tx, ticket.id, user.id, 'status_changed', {
        status: { from: ticket.status, to: 'resolved' },
        resolution: { from: null, to: note },
        because: { from: null, to: because },
      });
    });
  }

  /** A ticket is resolved once its subtasks and children are done and its required fields filled. */
  private async checkReadyToResolve(ticket: TicketRow) {
    const open = await this.openSubtasks(ticket.id);
    if (open.length)
      throw new ConflictException(
        `Finish or cancel its subtasks first: ${open.join(', ')}`,
      );
    const children = await this.openChildren(ticket.id);
    if (children.length)
      throw new ConflictException(
        `Resolve its child tickets first: ${children.join(', ')}`,
      );
    if (await this.needsTime(ticket.id))
      throw new ConflictException(
        'Log the time you spent first: this workspace asks for it before a ticket is resolved',
      );
    this.fields.prepare(tableFor(ticket.type), {
      values: this.values(ticket),
      before: ticket.custom,
      state: 'resolved',
      scope: 'update',
    });
  }

  /** Staff edit priority, category and assignment. Assigning a New ticket moves it to Assigned. */
  async update(
    user: User,
    ref: string,
    input: UpdateTicketDto,
    { quiet = false }: WriteOptions = {},
  ) {
    const before = await this.findOne(user, ref);
    const ticket = await this.row(before.id);
    const customer =
      input.company === undefined && input.contactId === undefined
        ? {}
        : await this.customers.chosen(user, input, ticket);
    // Each field the request changes needs its own say-so: priority, category, group, assignee, customer.
    const asked: [TicketField, boolean][] = [
      ['priority', !!input.priority && input.priority !== ticket.priority],
      [
        'category',
        !!input.categoryId && input.categoryId !== ticket.categoryId,
      ],
      [
        'group',
        !!input.assignedGroupId &&
          input.assignedGroupId !== ticket.assignedGroupId,
      ],
      [
        'assignee',
        input.assigneeId !== undefined &&
          input.assigneeId !== ticket.assigneeId,
      ],
      [
        'company',
        customer.companyId !== undefined && input.company !== undefined,
      ],
      [
        'contact',
        customer.contactId !== undefined && input.contactId !== undefined,
      ],
    ];
    const changing = asked
      .filter(([, changed]) => changed)
      .map(([field]) => field);
    if (input.custom)
      await this.authorizationService.authorize(
        TicketPolicy,
        'updateCustom',
        user,
        ticket,
      );
    else if (!changing.length)
      await this.authorizationService.authorize(
        TicketPolicy,
        'update',
        user,
        ticket,
      );
    for (const field of changing)
      await this.authorizationService.authorize(
        TicketPolicy,
        'updateField',
        user,
        ticket,
        field,
      );

    const set: Partial<TicketRow> = { ...customer };
    const changes: Changes = {};
    if (customer.companyId !== undefined) {
      const names = await this.customers.named(
        [ticket.companyId, customer.companyId].filter((c) => !!c) as string[],
      );
      const name = (id: string | null) =>
        names.find((c) => c.id === id)?.name ?? null;
      changes.company = {
        from: name(ticket.companyId),
        to: name(customer.companyId),
      };
    }
    // By id: activity() says what they're called now, so erasing one leaves no name here.
    if (customer.contactId !== undefined)
      changes.contact = { from: ticket.contactId, to: customer.contactId };
    if (input.priority && input.priority !== ticket.priority) {
      set.priority = input.priority;
      changes.priority = { from: ticket.priority, to: input.priority };
    }
    if (input.categoryId && input.categoryId !== ticket.categoryId) {
      const category = await this.db.query.categories.findFirst({
        where: and(
          eq(categories.id, input.categoryId),
          inOrg(categories.orgId),
        ),
      });
      if (!category?.active)
        throw new BadRequestException('Category not found');
      set.categoryId = category.id;
      changes.category = {
        from: before.category?.name ?? null,
        to: category.name,
      };
    }
    let groupName = before.group?.name ?? null;
    if (
      input.assignedGroupId &&
      input.assignedGroupId !== ticket.assignedGroupId
    ) {
      const group = await this.db.query.groups.findFirst({
        where: and(eq(groups.id, input.assignedGroupId), inOrg(groups.orgId)),
      });
      if (!group) throw new BadRequestException('Group not found');
      set.assignedGroupId = group.id;
      changes.group = { from: groupName, to: group.name };
      groupName = group.name;
    } else if (
      !input.assignedGroupId &&
      set.categoryId &&
      ticket.status === 'new' &&
      !ticket.assignedGroupId
    ) {
      // Triage: giving a New ticket a category routes it the way a new ticket would be.
      const routed = await this.routingService.routeFor({
        categoryId: set.categoryId,
      });
      const group = routed
        ? await this.db.query.groups.findFirst({
            where: and(eq(groups.id, routed), inOrg(groups.orgId)),
          })
        : undefined;
      if (group) {
        set.assignedGroupId = group.id;
        changes.group = { from: null, to: group.name };
        groupName = group.name;
      }
    }

    // An assignee must belong to the ticket's group.
    const groupId = set.assignedGroupId ?? ticket.assignedGroupId;
    if (
      input.assigneeId !== undefined &&
      input.assigneeId !== ticket.assigneeId
    ) {
      let name: string | null = null;
      if (input.assigneeId) {
        const target = await this.db.query.users.findFirst({
          where: and(eq(users.id, input.assigneeId), inOrg(users.orgId)),
        });
        if (!target?.active || !isStaff(target))
          throw new BadRequestException('Assignee must be an active agent');
        if (
          groupId &&
          !(await this.routingService.isMember(groupId, target.id))
        ) {
          throw new BadRequestException(
            `${target.name} is not a member of ${groupName}`,
          );
        }
        name = target.name;
      }
      set.assigneeId = input.assigneeId;
      changes.assignee = { from: before.assignee?.name ?? null, to: name };
    } else if (
      set.assignedGroupId &&
      ticket.assigneeId &&
      !(await this.routingService.isMember(
        set.assignedGroupId,
        ticket.assigneeId,
      ))
    ) {
      // Moving to a group the current assignee isn't in hands the ticket to that group's queue.
      set.assigneeId = null;
      changes.assignee = { from: before.assignee?.name ?? null, to: null };
    }
    const after = { ...ticket, ...set };
    const custom = this.fields.prepare(tableFor(ticket.type), {
      values: this.values(after),
      custom: input.custom,
      before: ticket.custom,
      state:
        after.status === 'new' && after.assignedGroupId
          ? 'assigned'
          : after.status,
      scope: 'update',
    });
    Object.assign(
      changes,
      this.fields.describeChanges(tableFor(ticket.type), ticket.custom, custom),
    );
    if (input.custom) set.custom = custom;
    if (!Object.keys(changes).length) return before;

    const assignedNow =
      ticket.status === 'new' &&
      !!(set.assignedGroupId ?? set.assigneeId ?? ticket.assignedGroupId);
    if (assignedNow) set.status = 'assigned';

    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(tickets)
        .set(set)
        .where(
          and(eq(tickets.id, ticket.id), eq(tickets.status, ticket.status)),
        )
        .returning({ id: tickets.id });
      if (!updated.length)
        throw new ConflictException(
          'The ticket changed meanwhile; reload and try again',
        );
      if (set.priority || set.companyId !== undefined)
        await this.slaService.reprioritise(tx, after, new Date());
      if (set.companyId)
        await this.slaService.startMissing(tx, after, new Date());
      await this.audit(tx, ticket.id, user.id, 'updated', changes);
      // A new assignee hears of it; with nobody assigned, a new group's queue does.
      const assigneeNow =
        set.assigneeId !== undefined ? set.assigneeId : ticket.assigneeId;
      if (
        !quiet &&
        ((changes.assignee && assigneeNow) || (changes.group && !assigneeNow))
      ) {
        await this.notifications.notify(tx, {
          type: 'assigned',
          ticketId: ticket.id,
          actorId: user.id,
          groupId: groupId ?? null,
          assigneeId: assigneeNow ?? null,
        });
      }
      if (assignedNow) {
        await this.audit(tx, ticket.id, user.id, 'status_changed', {
          status: { from: 'new', to: 'assigned' },
        });
      }
    });
    return this.findOne(user, ticket.id);
  }

  /** SLA clocks follow the status: see docs/requirements.md. */
  private async moveClocks(
    tx: Pick<Db, 'select' | 'insert' | 'update'>,
    ticket: TicketRow,
    to: TicketStatus,
    set: Partial<TicketRow>,
    now: Date,
  ) {
    if (set.firstRespondedAt && !ticket.firstRespondedAt)
      await this.slaService.stopResponse(tx, ticket.id, now);
    if (to === 'on_hold')
      await this.slaService.pauseResolution(tx, ticket.id, now);
    if (to === 'resolved') {
      // Resolving answers the requester, and waits for them: the resolution clock pauses until they close or reopen.
      await this.slaService.stopResponse(tx, ticket.id, now);
      await this.slaService.pauseResolution(tx, ticket.id, now);
    }
    if (
      to === 'in_progress' &&
      (ticket.status === 'on_hold' || ticket.status === 'resolved')
    ) {
      await this.slaService.resumeResolution(tx, ticket.id, now);
    }
    if (to === 'closed' || to === 'rejected')
      await this.slaService.stopAll(tx, ticket.id, now);
  }

  private async problem(user: User, problemId: string | null) {
    if (!problemId || !this.access.can(user, 'problems', 'read')) return null;
    const [problem] = await this.db
      .select({
        id: problems.id,
        number: problems.number,
        title: problems.title,
        status: problems.status,
        workaround: problems.workaround,
      })
      .from(problems)
      .where(and(eq(problems.id, problemId), inOrg(problems.orgId)));
    return problem ?? null;
  }

  /** Whether resolving waits for time to be logged: the workspace's setting, and nobody has yet. */
  private async needsTime(ticketId: string) {
    const org = await this.db.query.organisations.findFirst({
      where: eq(organisations.id, orgId()),
      columns: { requireTime: true },
    });
    if (!org?.requireTime) return false;
    const [logged] = await this.db
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .leftJoin(subtasks, eq(subtasks.id, timeEntries.subtaskId))
      .where(
        or(eq(timeEntries.ticketId, ticketId), eq(subtasks.parentId, ticketId)),
      )
      .limit(1);
    return !logged;
  }

  /** Numbers of the ticket's subtasks that are still open. */
  private async openSubtasks(ticketId: string) {
    const rows = await this.db
      .select({ number: subtasks.number })
      .from(subtasks)
      .where(
        and(
          eq(subtasks.parentId, ticketId),
          inArray(subtasks.status, [...OPEN_SUBTASK]),
        ),
      )
      .orderBy(asc(subtasks.number));
    return rows.map((r) => r.number);
  }

  /**
   * A ticket's parent and children, as far as this person may see them, and the numbers of its
   * children still open (numbers only, like open subtasks: resolving waits for them).
   */
  private async links(user: User, ticketId: string) {
    const readable = (await this.access.ticketReadFilter(user)) ?? sql`false`;
    const summary = {
      id: tickets.id,
      number: tickets.number,
      title: tickets.title,
      type: tickets.type,
      status: tickets.status,
      priority: tickets.priority,
    };
    const [[parent], children, openChildren] = await Promise.all([
      this.db
        .select(summary)
        .from(ticketLinks)
        .innerJoin(tickets, eq(tickets.id, ticketLinks.parentId))
        .where(and(eq(ticketLinks.childId, ticketId), readable)),
      this.db
        .select(summary)
        .from(ticketLinks)
        .innerJoin(tickets, eq(tickets.id, ticketLinks.childId))
        .where(and(eq(ticketLinks.parentId, ticketId), readable))
        .orderBy(asc(tickets.number)),
      this.openChildren(ticketId),
    ]);
    return { parent: parent ?? null, children, openChildren };
  }

  /** Numbers of the ticket's child tickets that are still open (not resolved, closed or rejected). */
  async openChildren(ticketId: string) {
    const rows = await this.db
      .select({ number: tickets.number })
      .from(ticketLinks)
      .innerJoin(tickets, eq(tickets.id, ticketLinks.childId))
      .where(
        and(
          eq(ticketLinks.parentId, ticketId),
          inArray(tickets.status, [...ACTIVE_STATUSES]),
        ),
      )
      .orderBy(asc(tickets.number));
    return rows.map((r) => r.number);
  }

  /** Built-in field values by the names field rules use. */
  private values(
    t: Pick<
      TicketRow,
      | 'title'
      | 'description'
      | 'priority'
      | 'categoryId'
      | 'assignedGroupId'
      | 'assigneeId'
    >,
  ) {
    return {
      title: t.title,
      description: t.description,
      priority: t.priority,
      category: t.categoryId,
      group: t.assignedGroupId,
      assignee: t.assigneeId,
    };
  }

  /** The ticket's audit trail, oldest first. */
  async activity(user: User, ref: string) {
    const { id } = await this.findOne(user, ref);
    const entries = await this.db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        changes: auditLog.changes,
        createdAt: auditLog.createdAt,
        actor: { id: users.id, name: users.name },
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(
        and(
          inOrg(auditLog.orgId),
          eq(auditLog.entityType, 'ticket'),
          eq(auditLog.entityId, id),
        ),
      )
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id))
      // How the desk goes about its work is its own.
      .then((all) =>
        usesDesk(user) ? all : all.filter((e) => !DESK_ONLY.has(e.action)),
      );
    // Problems, changes and assets are the desk's own: whoever can't read them isn't told of them here either.
    const problems = this.access.can(user, 'problems', 'read');
    const planned = this.access.can(user, 'changes', 'read');
    const owned = this.access.can(user, 'assets', 'read');
    const told = await this.withCustomers(user, entries);
    if (problems && planned && owned) return told;
    return told
      .filter(
        (e) =>
          (problems || !e.action.startsWith('problem_')) &&
          (planned || !e.action.startsWith('change_')) &&
          (owned || !e.action.startsWith('asset_')),
      )
      .map((e) => {
        const { because: _, ...changes } = (e.changes ?? {}) as Changes;
        return { ...e, changes: e.changes && changes };
      });
  }

  /** History with contacts by name, and without the customer for people who may not see it. */
  private async withCustomers<
    T extends { action: string; changes: Changes | null },
  >(user: User, entries: T[]): Promise<T[]> {
    const mentions = (e: T) =>
      !!e.changes &&
      ['customer_set', 'updated'].includes(e.action) &&
      ('company' in e.changes || 'contact' in e.changes);
    if (!entries.some(mentions)) return entries;
    const sees = this.customers.sees(user);
    const names = await this.customers.contactNames(
      entries
        .filter(mentions)
        .flatMap((e) =>
          [e.changes!.contact?.from, e.changes!.contact?.to].filter(
            (id) => typeof id === 'string',
          ),
        ),
    );
    const name = (id: unknown) =>
      typeof id === 'string' ? (names.get(id) ?? null) : null;
    return entries.flatMap((e) => {
      if (!mentions(e)) return [e];
      const { company, contact, ...changes } = e.changes!;
      if (sees.company && company) changes.company = company;
      if (sees.contact && contact)
        changes.contact = { from: name(contact.from), to: name(contact.to) };
      return Object.keys(changes).length ? [{ ...e, changes }] : [];
    });
  }

  /** The ticket row with its approval chain: what the access rules' conditions look at. */
  async row(id: string) {
    const ticket = await this.db.query.tickets.findFirst({
      where: and(eq(tickets.id, id), inOrg(tickets.orgId)),
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    return { ...ticket, ...(await this.involved(id)) };
  }

  /** People an access rule's condition may let in: its approvers, and whoever else it affects. */
  private async involved(ticketId: string) {
    const [approvers, affected] = await Promise.all([
      this.db
        .select({ id: approvals.approverId })
        .from(approvals)
        .where(eq(approvals.ticketId, ticketId)),
      this.db
        .select({ id: ticketAffected.userId })
        .from(ticketAffected)
        .where(eq(ticketAffected.ticketId, ticketId)),
    ]);
    return {
      approverIds: approvers.map((a) => a.id),
      affectedIds: affected.map((a) => a.id),
    };
  }

  /** The ticket this one is a duplicate of, and its own duplicates, as far as this person may see them. */
  private async merges(user: User, ticketId: string) {
    const readable = (await this.access.ticketReadFilter(user)) ?? sql`false`;
    const brief = {
      id: tickets.id,
      number: tickets.number,
      title: tickets.title,
    };
    const [[mergedInto], merged] = await Promise.all([
      this.db
        .select(brief)
        .from(ticketMerges)
        .innerJoin(tickets, eq(tickets.id, ticketMerges.survivorId))
        .where(and(eq(ticketMerges.duplicateId, ticketId), readable)),
      this.db
        .select(brief)
        .from(ticketMerges)
        .innerJoin(tickets, eq(tickets.id, ticketMerges.duplicateId))
        .where(and(eq(ticketMerges.survivorId, ticketId), readable))
        .orderBy(asc(tickets.number)),
    ]);
    return { mergedInto: mergedInto ?? null, merged };
  }

  /** Who else it affects: the desk sees everyone, anyone else only whether they're one of them. */
  private async affected(user: User, ticketId: string) {
    const people = await this.db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(ticketAffected)
      .innerJoin(users, eq(users.id, ticketAffected.userId))
      .where(eq(ticketAffected.ticketId, ticketId))
      .orderBy(asc(users.name));
    return {
      affected: usesDesk(user) ? people : [],
      affectsMe: people.some((p) => p.id === user.id),
    };
  }

  audit(
    tx: Pick<Db, 'insert'>,
    ticketId: string,
    actorId: string | null,
    action: string,
    changes?: Changes,
  ) {
    return tx.insert(auditLog).values({
      orgId: orgId(),
      entityType: 'ticket',
      entityId: ticketId,
      actorId,
      action,
      changes,
    });
  }
}
