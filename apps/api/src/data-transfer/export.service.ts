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
  companies,
  contacts,
  deals,
  salesDocuments,
  dealStages,
  organisations,
  groupMembers,
  groups,
  kbArticles,
  problems,
  assetClasses,
  assetRelations,
  assets,
  changeProblems,
  changes,
  changeTemplates,
  changeTickets,
  slaPolicies,
  subtasks,
  tickets,
  users,
} from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import type { CustomTable } from '../fields/field-catalog.js';
import { TimeService } from '../time/time.service.js';
import type { TimeRange } from '../time/time.schemas.js';
import { AssetsService } from '../assets/assets.service.js';
import type { ListAssetsQuery } from '../assets/assets.schemas.js';
import { CompaniesService } from '../crm/companies.service.js';
import { ContactsService } from '../crm/contacts.service.js';
import type { ListDocumentsQuery } from '../billing/billing.schemas.js';
import { SalesDocumentsService } from '../billing/sales-documents.service.js';
import { DealsService } from '../crm/deals.service.js';
import type { ListDealsQuery } from '../crm/deals.schemas.js';
import type {
  ListCompaniesQuery,
  ListContactsQuery,
} from '../crm/crm.schemas.js';
import { ChangesService } from '../changes/changes.service.js';
import type { ListChangesQuery } from '../changes/changes.schemas.js';
import { ProblemsService } from '../problems/problems.service.js';
import type { ListProblemsQuery } from '../problems/problems.schemas.js';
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
  'problems',
  'changes',
  'assets',
  'companies',
  'contacts',
  'deals',
  'quotes',
  'invoices',
  'users',
  'groups',
  'categories',
  'catalog',
  'knowledge',
  'slas',
  'time',
] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];

export type TicketFilters = Omit<
  ListTicketsQuery,
  'page' | 'pageSize' | 'type'
>;
export type SubtaskFilters = Omit<ListSubtasksQuery, 'page' | 'pageSize'>;
export type ProblemFilters = Omit<ListProblemsQuery, 'page' | 'pageSize'>;
export type ChangeFilters = Omit<ListChangesQuery, 'page' | 'pageSize'>;
export type AssetFilters = Omit<ListAssetsQuery, 'page' | 'pageSize'>;
export type CompanyFilters = Omit<ListCompaniesQuery, 'page' | 'pageSize'>;
export type ContactFilters = Omit<ListContactsQuery, 'page' | 'pageSize'>;
export type DocumentFilters = Omit<ListDocumentsQuery, 'page' | 'pageSize'>;
export type DealFilters = Omit<ListDealsQuery, 'page' | 'pageSize'>;
/** One list's filters, as the table's own schema checked them. */
export type ExportFilters =
  | TicketFilters
  | SubtaskFilters
  | ProblemFilters
  | ChangeFilters
  | AssetFilters
  | CompanyFilters
  | ContactFilters
  | DealFilters
  | DocumentFilters
  | TimeRange;

const requester = alias(users, 'requester');
const createdBy = alias(users, 'created_by');
const assignee = alias(users, 'assignee');
const manager = alias(users, 'manager');
const author = alias(users, 'author');
const parentCompany = alias(companies, 'parent_company');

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
    private readonly problemsService: ProblemsService,
    private readonly changesService: ChangesService,
    private readonly assetsService: AssetsService,
    private readonly companiesService: CompaniesService,
    private readonly contactsService: ContactsService,
    private readonly dealsService: DealsService,
    private readonly documentsService: SalesDocumentsService,
    private readonly timeService: TimeService,
  ) {}

  async export(
    user: User,
    table: ExportTable,
    format: ExportFormat,
    filters: ExportFilters,
  ) {
    const { columns, rows } = await this.rows(user, table, filters);
    const exportedAt = new Date();
    const body = write(format, columns, rows, {
      table,
      instance: appUrl(),
      exportedAt,
    });
    const stamp = exportedAt.toISOString().slice(0, 16).replace(/[-:T]/g, '');
    return {
      body,
      contentType: CONTENT_TYPES[format],
      filename: `${table}-${stamp}.${format}`,
      rows: rows.length,
    };
  }

  /** A table's rows as this person may see them, added columns included. Reports use it too. */
  async rows(
    user: User,
    table: ExportTable,
    filters: ExportFilters,
  ): Promise<{ columns: ExportColumn[]; rows: ExportRow[] }> {
    const { columns, rows } = await this.load(user, table, filters);
    // Added columns, after the built-in ones. A key that clashes with a built-in column gets a prefix.
    const taken = new Set(columns.map((c) => c.key));
    const added = (table === 'time' || table === 'quotes' || table === 'invoices' ? [] : this.fields.fields(table))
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
    return { columns: allColumns, rows: allRows };
  }

  private async load(
    user: User,
    table: ExportTable,
    filters: ExportFilters,
  ): Promise<{ columns: ExportColumn[]; rows: Record<string, unknown>[] }> {
    switch (table) {
      case 'incidents':
      case 'requests':
        return this.tickets(user, table, filters as TicketFilters);
      case 'subtasks':
        return this.subtasks(user, filters as SubtaskFilters);
      case 'problems':
        return this.problems(user, filters as ProblemFilters);
      case 'changes':
        return this.changes(user, filters as ChangeFilters);
      case 'assets':
        return this.assets(user, filters as AssetFilters);
      case 'companies':
        return this.companies(user, filters as CompanyFilters);
      case 'contacts':
        return this.contacts(user, filters as ContactFilters);
      case 'deals':
        return this.deals(user, filters as DealFilters);
      case 'quotes':
      case 'invoices':
        return this.documents(user, table, filters as DocumentFilters);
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
      case 'time':
        return this.time(user, filters as TimeRange);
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

  /** Only for people who may see companies. */
  private companyColumn(user: User): [string, string][] {
    return this.access.can(user, 'companies', 'read')
      ? [['company', 'Company']]
      : [];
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
        company: companies.name,
        contact: contacts.email,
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
      .leftJoin(companies, eq(companies.id, tickets.companyId))
      .leftJoin(contacts, eq(contacts.id, tickets.contactId))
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
      ...this.companyColumn(user),
      ...(this.access.can(user, 'contacts', 'read')
        ? ([['contact', 'Contact']] as [string, string][])
        : []),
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

  private async problems(user: User, filters: ProblemFilters) {
    const where = await this.problemsService.listWhere(user, filters);
    const rows = await this.db
      .select({
        sys_id: problems.id,
        number: problems.number,
        status: problems.status,
        priority: problems.priority,
        title: problems.title,
        description: problems.description,
        root_cause: problems.rootCause,
        workaround: problems.workaround,
        assignment_group: groups.name,
        assigned_to: assignee.email,
        incidents: sql<
          string[]
        >`array(select ${tickets.number} from ${tickets} where ${tickets.problemId} = ${problems.id} order by ${tickets.number})`,
        article: kbArticles.slug,
        resolution_note: problems.resolutionNote,
        created_by: createdBy.email,
        resolved_at: problems.resolvedAt,
        closed_at: problems.closedAt,
        created_at: problems.createdAt,
        updated_at: problems.updatedAt,
        custom: problems.custom,
      })
      .from(problems)
      .innerJoin(createdBy, eq(createdBy.id, problems.createdById))
      .leftJoin(groups, eq(groups.id, problems.assignedGroupId))
      .leftJoin(assignee, eq(assignee.id, problems.assigneeId))
      .leftJoin(kbArticles, eq(kbArticles.id, problems.articleId))
      .where(where)
      .orderBy(desc(problems.createdAt), desc(problems.number))
      .limit(MAX_EXPORT_ROWS + 1);
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['number', 'Number'],
      ['status', 'Status'],
      ['priority', 'Priority'],
      ['title', 'Title'],
      ['description', 'Description'],
      ['root_cause', 'Root cause'],
      ['workaround', 'Workaround'],
      ['assignment_group', 'Assignment group'],
      ['assigned_to', 'Assigned to'],
      ['incidents', 'Incidents'],
      ['article', 'Article'],
      ['resolution_note', 'Resolution note'],
      ['created_by', 'Created by'],
      ['resolved_at', 'Resolved'],
      ['closed_at', 'Closed'],
      ['created_at', 'Created'],
      ['updated_at', 'Updated'],
    );
    return { columns, rows: this.capped(rows) };
  }

  private async changes(user: User, filters: ChangeFilters) {
    const where = await this.changesService.listWhere(user, filters);
    const rows = await this.db
      .select({
        sys_id: changes.id,
        number: changes.number,
        type: changes.type,
        status: changes.status,
        risk: changes.risk,
        impact: changes.impact,
        title: changes.title,
        description: changes.description,
        services: changes.services,
        planned_start: changes.plannedStart,
        planned_end: changes.plannedEnd,
        implementation_plan: changes.implementationPlan,
        backout_plan: changes.backoutPlan,
        test_plan: changes.testPlan,
        override_reason: changes.overrideReason,
        template: changeTemplates.name,
        assignment_group: groups.name,
        assigned_to: assignee.email,
        linked: sql<
          string[]
        >`array(select ${tickets.number} from ${changeTickets} join ${tickets} on ${tickets.id} = ${changeTickets.ticketId} where ${changeTickets.changeId} = ${changes.id} union all select ${problems.number} from ${changeProblems} join ${problems} on ${problems.id} = ${changeProblems.problemId} where ${changeProblems.changeId} = ${changes.id} order by 1)`,
        outcome: changes.outcome,
        close_note: changes.closeNote,
        created_by: createdBy.email,
        started_at: changes.startedAt,
        finished_at: changes.finishedAt,
        closed_at: changes.closedAt,
        created_at: changes.createdAt,
        updated_at: changes.updatedAt,
        custom: changes.custom,
      })
      .from(changes)
      .innerJoin(createdBy, eq(createdBy.id, changes.createdById))
      .leftJoin(groups, eq(groups.id, changes.assignedGroupId))
      .leftJoin(assignee, eq(assignee.id, changes.assigneeId))
      .leftJoin(changeTemplates, eq(changeTemplates.id, changes.templateId))
      .where(where)
      .orderBy(desc(changes.createdAt), desc(changes.number))
      .limit(MAX_EXPORT_ROWS + 1);
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['number', 'Number'],
      ['type', 'Type'],
      ['status', 'Status'],
      ['risk', 'Risk'],
      ['impact', 'Impact'],
      ['title', 'Title'],
      ['description', 'Description'],
      ['services', 'Affected services'],
      ['planned_start', 'Planned start'],
      ['planned_end', 'Planned end'],
      ['implementation_plan', 'Implementation plan'],
      ['backout_plan', 'Backout plan'],
      ['test_plan', 'Test plan'],
      ['override_reason', 'Override reason'],
      ['template', 'Template'],
      ['assignment_group', 'Assignment group'],
      ['assigned_to', 'Assigned to'],
      ['linked', 'Linked records'],
      ['outcome', 'Outcome'],
      ['close_note', 'Close note'],
      ['created_by', 'Created by'],
      ['started_at', 'Started'],
      ['finished_at', 'Finished'],
      ['closed_at', 'Closed'],
      ['created_at', 'Created'],
      ['updated_at', 'Updated'],
    );
    return { columns, rows: this.capped(rows) };
  }

  /** Every entry, or the time report's totals by group, agent, category, ticket or company. */
  private async time(user: User, { by, ...range }: TimeRange) {
    if (by === 'entry')
      return {
        columns: cols(
          ['sys_id', 'Sys ID'],
          ['date', 'Date'],
          ['person', 'Person'],
          ['ticket', 'Ticket'],
          ['subtask', 'Subtask'],
          ['title', 'Title'],
          ['group', 'Assignment group'],
          ['category', 'Category'],
          ...this.companyColumn(user),
          ['minutes', 'Minutes'],
          ['billable', 'Billable'],
          ['note', 'Note'],
          ['logged_at', 'Logged'],
        ),
        rows: this.capped(
          await this.timeService.entries(user, range, MAX_EXPORT_ROWS + 1),
        ).map(({ id, workDate, loggedAt, ...row }) => ({
          ...row,
          sys_id: id,
          date: workDate,
          logged_at: loggedAt,
        })),
      };
    const { rows } = await this.timeService.report(
      user,
      by,
      range,
      MAX_EXPORT_ROWS + 1,
    );
    const label = {
      group: 'Assignment group',
      agent: 'Agent',
      category: 'Category',
      ticket: 'Ticket',
      company: 'Company',
    }[by];
    return {
      columns: cols(
        [by, label],
        ...(by === 'ticket'
          ? ([['title', 'Title']] as [string, string][])
          : ([['tickets', 'Tickets']] as [string, string][])),
        ['minutes', 'Minutes'],
        ['billable_minutes', 'Billable minutes'],
        ['entries', 'Entries'],
      ),
      rows: this.capped(rows).map((r) => ({
        [by]: r.label,
        title: r.title,
        tickets: r.tickets,
        minutes: r.minutes,
        billable_minutes: r.billable,
        entries: r.entries,
      })),
    };
  }

  /** Each class's own fields are columns too, named `class_` and the field's key. */
  private async assets(user: User, filters: AssetFilters) {
    const where = await this.assetsService.listWhere(user, filters);
    const related = (type: string) =>
      sql<
        string[]
      >`array(select other.tag from ${assetRelations} r join ${assets} other on other.id = r.to_id where r.from_id = ${assets.id} and r.type = ${type} order by 1)`;
    const rows = await this.db
      .select({
        sys_id: assets.id,
        tag: assets.tag,
        name: assets.name,
        class: assetClasses.name,
        status: assets.status,
        serial: assets.serial,
        owner: assignee.email,
        support_group: groups.name,
        company: companies.name,
        location: assets.location,
        description: assets.description,
        depends_on: related('depends_on'),
        runs_on: related('runs_on'),
        connects_to: related('connects_to'),
        created_at: assets.createdAt,
        updated_at: assets.updatedAt,
        attributes: assets.attributes,
        custom: assets.custom,
      })
      .from(assets)
      .innerJoin(assetClasses, eq(assetClasses.id, assets.classId))
      .leftJoin(groups, eq(groups.id, assets.supportGroupId))
      .leftJoin(assignee, eq(assignee.id, assets.ownerId))
      .leftJoin(companies, eq(companies.id, assets.companyId))
      .where(where)
      .orderBy(asc(assets.tag))
      .limit(MAX_EXPORT_ROWS + 1);
    const fields = await this.assetsService.classFields();
    const columns = cols(
      ['sys_id', 'Sys ID'],
      ['tag', 'Asset tag'],
      ['name', 'Name'],
      ['class', 'Class'],
      ['status', 'Status'],
      ['serial', 'Serial number'],
      ['owner', 'Owner'],
      ['support_group', 'Support group'],
      ...this.companyColumn(user),
      ['location', 'Location'],
      ['description', 'Description'],
      ...fields.map((f): [string, string] => [`class_${f.key}`, f.label]),
      ['depends_on', 'Depends on'],
      ['runs_on', 'Runs on'],
      ['connects_to', 'Connects to'],
      ['created_at', 'Created'],
      ['updated_at', 'Updated'],
    );
    return {
      columns,
      rows: this.capped(rows).map(({ attributes, ...row }) => ({
        ...row,
        ...Object.fromEntries(
          fields.map((f) => [`class_${f.key}`, customCell(attributes[f.key])]),
        ),
      })),
    };
  }

  private async companies(user: User, filters: CompanyFilters) {
    const where = await this.companiesService.listWhere(user, filters);
    const rows = await this.db
      .select({
        sys_id: companies.id,
        number: companies.number,
        name: companies.name,
        status: companies.status,
        website: companies.website,
        domains: companies.domains,
        industry: companies.industry,
        owner: assignee.email,
        part_of: parentCompany.name,
        address: companies.address,
        description: companies.description,
        created_at: companies.createdAt,
        updated_at: companies.updatedAt,
        custom: companies.custom,
      })
      .from(companies)
      .leftJoin(assignee, eq(assignee.id, companies.ownerId))
      .leftJoin(parentCompany, eq(parentCompany.id, companies.parentId))
      .where(where)
      .orderBy(asc(companies.number))
      .limit(MAX_EXPORT_ROWS + 1);
    return {
      columns: cols(
        ['sys_id', 'Sys ID'],
        ['number', 'Number'],
        ['name', 'Name'],
        ['status', 'Status'],
        ['website', 'Website'],
        ['domains', 'Email domains'],
        ['industry', 'Industry'],
        ['owner', 'Owner'],
        ['part_of', 'Part of'],
        ['address', 'Address'],
        ['description', 'Description'],
        ['created_at', 'Created'],
        ['updated_at', 'Updated'],
      ),
      rows: this.capped(rows),
    };
  }

  private async contacts(user: User, filters: ContactFilters) {
    const where = await this.contactsService.listWhere(user, filters);
    const rows = await this.db
      .select({
        sys_id: contacts.id,
        name: contacts.name,
        email: contacts.email,
        phone: contacts.phone,
        job_title: contacts.jobTitle,
        company: companies.name,
        account: users.email,
        no_email: contacts.noEmail,
        no_phone: contacts.noPhone,
        active: contacts.active,
        notes: contacts.notes,
        created_at: contacts.createdAt,
        updated_at: contacts.updatedAt,
        custom: contacts.custom,
      })
      .from(contacts)
      .leftJoin(companies, eq(companies.id, contacts.companyId))
      .leftJoin(users, eq(users.id, contacts.userId))
      .where(where)
      .orderBy(asc(contacts.name), asc(contacts.id))
      .limit(MAX_EXPORT_ROWS + 1);
    return {
      columns: cols(
        ['sys_id', 'Sys ID'],
        ['name', 'Name'],
        ['email', 'Email'],
        ['phone', 'Phone'],
        ['job_title', 'Job title'],
        ['company', 'Company'],
        ['account', 'Account'],
        ['no_email', 'Don’t email'],
        ['no_phone', 'Don’t call'],
        ['active', 'Active'],
        ['notes', 'Notes'],
        ['created_at', 'Created'],
        ['updated_at', 'Updated'],
      ),
      rows: this.capped(rows),
    };
  }

  private async deals(user: User, filters: DealFilters) {
    const where = await this.dealsService.listWhere(user, filters);
    const rows = await this.db
      .select({
        sys_id: deals.id,
        number: deals.number,
        title: deals.title,
        company: companies.name,
        contact: contacts.email,
        stage: dealStages.name,
        outcome: dealStages.kind,
        value: deals.value,
        currency: organisations.currency,
        expected_close: deals.expectedClose,
        owner: assignee.email,
        lost_reason: deals.lostReason,
        description: deals.description,
        closed_at: deals.closedAt,
        created_at: deals.createdAt,
        updated_at: deals.updatedAt,
        custom: deals.custom,
      })
      .from(deals)
      .innerJoin(organisations, eq(organisations.id, deals.orgId))
      .innerJoin(dealStages, eq(dealStages.id, deals.stageId))
      .innerJoin(companies, eq(companies.id, deals.companyId))
      .leftJoin(contacts, eq(contacts.id, deals.contactId))
      .leftJoin(assignee, eq(assignee.id, deals.ownerId))
      .where(where)
      .orderBy(asc(deals.number))
      .limit(MAX_EXPORT_ROWS + 1);
    return {
      columns: cols(
        ['sys_id', 'Sys ID'],
        ['number', 'Number'],
        ['title', 'Title'],
        ...this.companyColumn(user),
        ...(this.access.can(user, 'contacts', 'read')
          ? ([['contact', 'Contact']] as [string, string][])
          : []),
        ['stage', 'Stage'],
        ['outcome', 'Outcome'],
        ['value', 'Value'],
        ['currency', 'Currency'],
        ['expected_close', 'Expected close'],
        ['owner', 'Owner'],
        ['lost_reason', 'Lost reason'],
        ['description', 'Description'],
        ['closed_at', 'Closed'],
        ['created_at', 'Created'],
        ['updated_at', 'Updated'],
      ),
      rows: this.capped(rows),
    };
  }

  /** One row for each quote or invoice, for the accounts. */
  private async documents(user: User, table: 'quotes' | 'invoices', filters: DocumentFilters) {
    const invoices = table === 'invoices';
    const where = await this.documentsService.listWhere(user, invoices ? 'invoice' : 'quote', filters);
    const rows = await this.db
      .select({
        sys_id: salesDocuments.id,
        number: salesDocuments.number,
        title: salesDocuments.title,
        status: salesDocuments.status,
        company: companies.name,
        billed_to: sql<string>`${salesDocuments.customer} ->> 'name'`,
        gstin: sql<string>`${salesDocuments.customer} ->> 'gstin'`,
        state: sql<string>`${salesDocuments.customer} ->> 'state'`,
        issued_on: salesDocuments.issuedOn,
        due_on: salesDocuments.dueOn,
        currency: salesDocuments.currency,
        before_tax: salesDocuments.subtotal,
        tax: salesDocuments.tax,
        total: salesDocuments.total,
        paid: salesDocuments.paid,
        balance: sql<string>`(${salesDocuments.total} - ${salesDocuments.paid})::text`,
        deal: deals.number,
        owner: assignee.email,
        created_at: salesDocuments.createdAt,
        updated_at: salesDocuments.updatedAt,
      })
      .from(salesDocuments)
      .innerJoin(companies, eq(companies.id, salesDocuments.companyId))
      .leftJoin(deals, eq(deals.id, salesDocuments.dealId))
      .leftJoin(assignee, eq(assignee.id, salesDocuments.ownerId))
      .where(where)
      .orderBy(asc(salesDocuments.number), asc(salesDocuments.createdAt))
      .limit(MAX_EXPORT_ROWS + 1);
    return {
      columns: cols(
        ['sys_id', 'Sys ID'],
        ['number', 'Number'],
        ['title', 'Title'],
        ['status', 'Status'],
        ...this.companyColumn(user),
        ['billed_to', 'Made out to'],
        ['gstin', 'GSTIN'],
        ['state', 'State code'],
        ['issued_on', invoices ? 'Issued' : 'Sent'],
        ['due_on', invoices ? 'Due' : 'Open until'],
        ['currency', 'Currency'],
        ['before_tax', 'Before tax'],
        ['tax', 'Tax'],
        ['total', 'Total'],
        ...(invoices
          ? ([
              ['paid', 'Paid'],
              ['balance', 'Still to pay'],
            ] as [string, string][])
          : []),
        ['deal', 'Deal'],
        ['owner', 'Owner'],
        ['created_at', 'Created'],
        ['updated_at', 'Updated'],
      ),
      rows: this.capped(rows),
    };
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
        visibility: catalogItems.visibility,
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
      ['visibility', 'Visibility'],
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
        visibility: kbArticles.visibility,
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
      ['visibility', 'Visibility'],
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
        companies: sql<
          string[]
        >`array(select c.name from ${companies} c where c.id = any(${slaPolicies.companyIds}) order by 1)`,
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
      ...(this.access.can(user, 'companies', 'read')
        ? ([['companies', 'For companies']] as [string, string][])
        : []),
    );
    return { columns, rows: this.capped(rows) };
  }
}
