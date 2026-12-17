import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AccessService } from '../access/access.service.js';
import type { Db } from '../database/db.js';
import {
  businessCalendars,
  catalogItems,
  categories,
  groupMembers,
  groups,
  kbArticles,
  slaPolicies,
  subtasks,
  tickets,
  users,
} from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import type { CustomTable } from '../fields/field-catalog.js';
import { SubtasksService } from '../subtasks/subtasks.service.js';
import type { ListSubtasksQuery } from '../subtasks/subtasks.schemas.js';
import { inOrg } from '../tenancy/tenant.js';
import { TicketsService } from '../tickets/tickets.service.js';
import type { ListTicketsQuery } from '../tickets/tickets.schemas.js';
import { appUrl } from '../assistant/links.js';
import { hasRole, type User } from '../users/user.js';
import {
  CONTENT_TYPES,
  write,
  type Cell,
  type ExportColumn,
  type ExportFormat,
  type ExportRow,
} from './formats.js';

/** Most rows one export holds: a view of the desk, not a backup (cloning is for that). */
export const MAX_EXPORT_ROWS = 10_000;

export const EXPORT_TABLES = [
  'incidents',
  'requests',
  'subtasks',
  'users',
  'groups',
  'categories',
  'catalog',
  'knowledge',
  'slas',
] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];

export type TicketFilters = Omit<
  ListTicketsQuery,
  'page' | 'pageSize' | 'type'
>;
export type SubtaskFilters = Omit<ListSubtasksQuery, 'page' | 'pageSize'>;

const requester = alias(users, 'requester');
const createdBy = alias(users, 'created_by');
const assignee = alias(users, 'assignee');
const manager = alias(users, 'manager');
const author = alias(users, 'author');

const cols = (...pairs: [key: string, label: string][]): ExportColumn[] =>
  pairs.map(([key, label]) => ({ key, label }));

/** What a custom field holds, as a cell: text, numbers and dates as they are; anything else as JSON. */
function customCell(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
    return value;
  if (Array.isArray(value) && value.every((v) => typeof v === 'string'))
    return value;
  return JSON.stringify(value);
}

/**
 * Exports the rows of one table, as the person asking may see them: ticket and subtask exports use
 * their list's filters and the access rules' read conditions, so they hold exactly what the list shows.
 * References are written readably (people by email, groups and categories by name), with each row's
 * id in `sys_id` so a file can come back in as updates.
 */
@Injectable()
export class ExportService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
    private readonly ticketsService: TicketsService,
    private readonly subtasksService: SubtasksService,
  ) {}

  async export(
    user: User,
    table: ExportTable,
    format: ExportFormat,
    filters: TicketFilters & SubtaskFilters,
  ) {
    const { columns, rows } = await this.load(user, table, filters);
    // Added columns, after the built-in ones. A key that clashes with a built-in column gets a prefix.
    const taken = new Set(columns.map((c) => c.key));
    const added = this.fields
      .fields(table)
      .filter((f) => !f.builtIn && f.active)
      .map((f) => ({
        field: f.key,
        key: taken.has(f.key) ? `custom_${f.key}` : f.key,
        label: f.label,
      }));
    const allColumns = [
      ...columns,
      ...added.map(({ key, label }) => ({ key, label })),
    ];
    const allRows = rows.map(({ custom, ...row }) => {
      const values = (custom ?? {}) as Record<string, unknown>;
      return {
        ...(row as ExportRow),
        ...Object.fromEntries(
          added.map((a) => [a.key, customCell(values[a.field])]),
        ),
      };
    });
    const exportedAt = new Date();
    const body = write(format, allColumns, allRows, {
      table,
      instance: appUrl(),
      exportedAt,
    });
    const stamp = exportedAt.toISOString().slice(0, 16).replace(/[-:T]/g, '');
    return {
      body,
      contentType: CONTENT_TYPES[format],
      filename: `${table}-${stamp}.${format}`,
      rows: allRows.length,
    };
  }

  private async load(
    user: User,
    table: ExportTable,
    filters: TicketFilters & SubtaskFilters,
  ): Promise<{ columns: ExportColumn[]; rows: Record<string, unknown>[] }> {
    switch (table) {
      case 'incidents':
      case 'requests':
        return this.tickets(user, table, filters);
      case 'subtasks':
        return this.subtasks(user, filters);
      case 'users':
        return this.users(user);
      case 'groups':
        return this.groups(user);
      case 'categories':
        return this.categories(user);
      case 'catalog':
        return this.catalog(user);
      case 'knowledge':
        return this.knowledge(user);
      case 'slas':
        return this.slas(user);
    }
  }

  /** Throws when a view holds more rows than one export takes. */
  private capped<T>(rows: T[]) {
    if (rows.length > MAX_EXPORT_ROWS) {
      throw new BadRequestException(
        `This view has more than ${MAX_EXPORT_ROWS.toLocaleString('en')} rows. Narrow it with a filter, then export again.`,
      );
    }
    return rows;
  }

  private mayRead(user: User, table: CustomTable) {
    if (!this.access.can(user, table, 'read'))
      throw new ForbiddenException('You can’t read this table');
  }

  private async tickets(
    user: User,
    table: 'incidents' | 'requests',
    filters: TicketFilters,
  ) {
    const type = table === 'incidents' ? 'incident' : 'service_request';
    const where = await this.ticketsService.listWhere(user, {
      ...filters,
      type,
    });
    const rows = await this.db
      .select({
        sys_id: tickets.id,
        number: tickets.number,
        status: tickets.status,
        priority: tickets.priority,
        title: tickets.title,
        description: tickets.description,
        requester: requester.email,
        requester_name: requester.name,
        opened_by: createdBy.email,
        category: categories.name,
        catalog_item: catalogItems.name,
        assignment_group: groups.name,
        assigned_to: assignee.email,
        on_hold_reason: tickets.onHoldReason,
        resolution_note: tickets.resolutionNote,
        rejection_reason: tickets.rejectionReason,
        first_responded_at: tickets.firstRespondedAt,
        resolved_at: tickets.resolvedAt,
        closed_at: tickets.closedAt,
        created_at: tickets.createdAt,
        updated_at: tickets.updatedAt,
        custom: tickets.custom,
      })
      .from(tickets)
      .innerJoin(requester, eq(requester.id, tickets.requesterId))
      .innerJoin(createdBy, eq(createdBy.id, tickets.createdById))
      .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
      .leftJoin(groups, eq(groups.id, tickets.assignedGroupId))
      .leftJoin(categories, eq(categories.id, tickets.categoryId))
      .leftJoin(catalogItems, eq(catalogItems.id, tickets.catalogItemId))
      .where(where)
      .orderBy(desc(tickets.createdAt), desc(tickets.number))
      .limit(MAX_EXPORT_ROWS + 1);
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['number', 'Number'],
      ['status', 'Status'],
      ['priority', 'Priority'],
      ['title', 'Title'],
      ['description', 'Description'],
      ['requester', 'Requester'],
      ['requester_name', 'Requester name'],
      ['opened_by', 'Opened by'],
      ['category', 'Category'],
      ...(table === 'requests'
        ? ([['catalog_item', 'Catalog item']] as [string, string][])
        : []),
      ['assignment_group', 'Assignment group'],
      ['assigned_to', 'Assigned to'],
      ['on_hold_reason', 'On hold reason'],
      ['resolution_note', 'Resolution note'],
      ...(table === 'requests'
        ? ([['rejection_reason', 'Rejection reason']] as [string, string][])
        : []),
      ['first_responded_at', 'First responded'],
      ['resolved_at', 'Resolved'],
      ['closed_at', 'Closed'],
      ['created_at', 'Created'],
      ['updated_at', 'Updated'],
    );
    return { columns, rows: this.capped(rows) };
  }

  private async subtasks(user: User, filters: SubtaskFilters) {
    const where = await this.subtasksService.listWhere(user, filters);
    const rows = await this.db
      .select({
        sys_id: subtasks.id,
        number: subtasks.number,
        parent: tickets.number,
        status: subtasks.status,
        priority: subtasks.priority,
        title: subtasks.title,
        description: subtasks.description,
        assignment_group: groups.name,
        assigned_to: assignee.email,
        created_by: createdBy.email,
        closed_at: subtasks.closedAt,
        created_at: subtasks.createdAt,
        updated_at: subtasks.updatedAt,
        custom: subtasks.custom,
      })
      .from(subtasks)
      // listWhere's filters name `tickets` for the parent.
      .innerJoin(tickets, eq(tickets.id, subtasks.parentId))
      .innerJoin(groups, eq(groups.id, subtasks.assignedGroupId))
      .innerJoin(createdBy, eq(createdBy.id, subtasks.createdById))
      .leftJoin(assignee, eq(assignee.id, subtasks.assigneeId))
      .where(where)
      .orderBy(desc(subtasks.createdAt), desc(subtasks.number))
      .limit(MAX_EXPORT_ROWS + 1);
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['number', 'Number'],
      ['parent', 'Parent'],
      ['status', 'Status'],
      ['priority', 'Priority'],
      ['title', 'Title'],
      ['description', 'Description'],
      ['assignment_group', 'Assignment group'],
      ['assigned_to', 'Assigned to'],
      ['created_by', 'Created by'],
      ['closed_at', 'Closed'],
      ['created_at', 'Created'],
      ['updated_at', 'Updated'],
    );
    return { columns, rows: this.capped(rows) };
  }

  /** People are personal data: admins only. Passwords and sign-in details never leave. */
  private async users(user: User) {
    if (!hasRole(user, 'admin'))
      throw new ForbiddenException('Only admins export people');
    const memberships = this.db
      .select({
        userId: groupMembers.userId,
        names: sql<
          string[]
        >`array_agg(${groups.name} order by ${groups.name})`.as('names'),
      })
      .from(groupMembers)
      .innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .groupBy(groupMembers.userId)
      .as('memberships');
    const rows = await this.db
      .select({
        sys_id: users.id,
        name: users.name,
        email: users.email,
        roles: users.roles,
        groups: memberships.names,
        active: users.active,
        availability: users.availability,
        created_at: users.createdAt,
        updated_at: users.updatedAt,
        custom: users.custom,
      })
      .from(users)
      .leftJoin(memberships, eq(memberships.userId, users.id))
      .where(inOrg(users.orgId))
      .orderBy(asc(users.name))
      .limit(MAX_EXPORT_ROWS + 1);
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['name', 'Name'],
      ['email', 'Email'],
      ['roles', 'Roles'],
      ['groups', 'Groups'],
      ['active', 'Active'],
      ['availability', 'Availability'],
      ['created_at', 'Created'],
      ['updated_at', 'Updated'],
    );
    return {
      columns,
      rows: this.capped(rows.map((r) => ({ ...r, groups: r.groups ?? [] }))),
    };
  }

  private async groups(user: User) {
    this.mayRead(user, 'groups');
    const members = alias(users, 'member');
    const memberships = this.db
      .select({
        groupId: groupMembers.groupId,
        emails: sql<
          string[]
        >`array_agg(${members.email} order by ${members.email})`.as('emails'),
      })
      .from(groupMembers)
      .innerJoin(members, eq(members.id, groupMembers.userId))
      .groupBy(groupMembers.groupId)
      .as('memberships');
    // Member emails are personal data: only people who may read users see them.
    const showMembers = this.access.can(user, 'users', 'read');
    const rows = await this.db
      .select({
        sys_id: groups.id,
        name: groups.name,
        description: groups.description,
        email: groups.email,
        manager: manager.email,
        members: memberships.emails,
        created_at: groups.createdAt,
        updated_at: groups.updatedAt,
        custom: groups.custom,
      })
      .from(groups)
      .leftJoin(manager, eq(manager.id, groups.managerId))
      .leftJoin(memberships, eq(memberships.groupId, groups.id))
      .where(inOrg(groups.orgId))
      .orderBy(asc(groups.name))
      .limit(MAX_EXPORT_ROWS + 1);
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['name', 'Name'],
      ['description', 'Description'],
      ['email', 'Email'],
      ['manager', 'Manager'],
      ...(showMembers ? ([['members', 'Members']] as [string, string][]) : []),
      ['created_at', 'Created'],
      ['updated_at', 'Updated'],
    );
    return {
      columns,
      rows: this.capped(
        rows.map(({ members: m, ...r }) =>
          showMembers ? { ...r, members: m ?? [] } : r,
        ),
      ),
    };
  }

  private async categories(user: User) {
    this.mayRead(user, 'categories');
    const rows = await this.db
      .select({
        sys_id: categories.id,
        name: categories.name,
        description: categories.description,
        routes_to: groups.name,
        active: categories.active,
        sort_order: categories.sortOrder,
        custom: categories.custom,
      })
      .from(categories)
      .leftJoin(groups, eq(groups.id, categories.defaultGroupId))
      .where(inOrg(categories.orgId))
      .orderBy(asc(categories.sortOrder), asc(categories.name))
      .limit(MAX_EXPORT_ROWS + 1);
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['name', 'Name'],
      ['description', 'Description'],
      ['routes_to', 'Routes to group'],
      ['active', 'Active'],
      ['sort_order', 'Order'],
    );
    return { columns, rows: this.capped(rows) };
  }

  private async catalog(user: User) {
    this.mayRead(user, 'catalog');
    const rows = await this.db
      .select({
        sys_id: catalogItems.id,
        name: catalogItems.name,
        description: catalogItems.description,
        category: categories.name,
        fulfilled_by: groups.name,
        default_priority: catalogItems.defaultPriority,
        requires_approval: catalogItems.requiresApproval,
        active: catalogItems.active,
        created_at: catalogItems.createdAt,
        updated_at: catalogItems.updatedAt,
        custom: catalogItems.custom,
      })
      .from(catalogItems)
      .leftJoin(categories, eq(categories.id, catalogItems.categoryId))
      .leftJoin(groups, eq(groups.id, catalogItems.fulfilmentGroupId))
      .where(
        and(
          inOrg(catalogItems.orgId),
          ...(this.access.can(user, 'catalog', 'write')
            ? []
            : [eq(catalogItems.active, true)]),
        ),
      )
      .orderBy(asc(catalogItems.name))
      .limit(MAX_EXPORT_ROWS + 1);
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['name', 'Name'],
      ['description', 'Description'],
      ['category', 'Category'],
      ['fulfilled_by', 'Fulfilled by'],
      ['default_priority', 'Default priority'],
      ['requires_approval', 'Requires approval'],
      ['active', 'Active'],
      ['created_at', 'Created'],
      ['updated_at', 'Updated'],
    );
    return { columns, rows: this.capped(rows) };
  }

  /** Readers get published articles only, as in the knowledge base; writers get drafts too. */
  private async knowledge(user: User) {
    this.mayRead(user, 'knowledge');
    const filters: SQL[] = [inOrg(kbArticles.orgId)];
    filters.push(
      this.access.can(user, 'knowledge', 'write')
        ? ne(kbArticles.status, 'archived')
        : eq(kbArticles.status, 'published'),
    );
    const rows = await this.db
      .select({
        sys_id: kbArticles.id,
        slug: kbArticles.slug,
        title: kbArticles.title,
        status: kbArticles.status,
        category: categories.name,
        body: kbArticles.body,
        author: author.email,
        published_at: kbArticles.publishedAt,
        created_at: kbArticles.createdAt,
        updated_at: kbArticles.updatedAt,
        custom: kbArticles.custom,
      })
      .from(kbArticles)
      .innerJoin(author, eq(author.id, kbArticles.authorId))
      .leftJoin(categories, eq(categories.id, kbArticles.categoryId))
      .where(and(...filters))
      .orderBy(desc(kbArticles.updatedAt))
      .limit(MAX_EXPORT_ROWS + 1);
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['slug', 'Slug'],
      ['title', 'Title'],
      ['status', 'Status'],
      ['category', 'Category'],
      ['body', 'Body'],
      ['author', 'Author'],
      ['published_at', 'Published'],
      ['created_at', 'Created'],
      ['updated_at', 'Updated'],
    );
    return { columns, rows: this.capped(rows) };
  }

  private async slas(user: User) {
    this.mayRead(user, 'slas');
    const rows = await this.db
      .select({
        sys_id: slaPolicies.id,
        name: slaPolicies.name,
        description: slaPolicies.description,
        priority: slaPolicies.priority,
        ticket_type: slaPolicies.ticketType,
        response_minutes: slaPolicies.responseMinutes,
        resolution_minutes: slaPolicies.resolutionMinutes,
        calendar: businessCalendars.name,
        warn_at_percent: slaPolicies.warnAtPercent,
        active: slaPolicies.active,
        custom: slaPolicies.custom,
      })
      .from(slaPolicies)
      .leftJoin(
        businessCalendars,
        eq(businessCalendars.id, slaPolicies.calendarId),
      )
      .where(inOrg(slaPolicies.orgId))
      .orderBy(asc(slaPolicies.priority), asc(slaPolicies.name))
      .limit(MAX_EXPORT_ROWS + 1);
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['name', 'Name'],
      ['description', 'Description'],
      ['priority', 'Priority'],
      ['ticket_type', 'Ticket type'],
      ['response_minutes', 'Response (minutes)'],
      ['resolution_minutes', 'Resolution (minutes)'],
      ['calendar', 'Calendar'],
      ['warn_at_percent', 'Warn at (%)'],
      ['active', 'Active'],
    );
    return { columns, rows: this.capped(rows) };
  }
}
