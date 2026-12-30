import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { AccessService } from '../access/access.service.js';
import type { Db } from '../database/db.js';
import {
  catalogItems,
  categories,
  dataImports,
  groups,
  kbArticles,
  problems,
  assetClasses,
  assets,
  companies,
  contacts,
  changes,
  changeTemplates,
  tickets,
  users,
  type ImportCounts,
} from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { KbService } from '../kb/kb.service.js';
import { createArticleSchema, updateArticleSchema } from '../kb/kb.schemas.js';
import {
  createProblemSchema,
  updateProblemSchema,
} from '../problems/problems.schemas.js';
import {
  createChangeSchema,
  updateChangeSchema,
} from '../changes/changes.schemas.js';
import {
  createAssetSchema,
  updateAssetSchema,
} from '../assets/assets.schemas.js';
import { AssetsService } from '../assets/assets.service.js';
import { CompaniesService } from '../crm/companies.service.js';
import { ContactsService } from '../crm/contacts.service.js';
import {
  createCompanySchema,
  createContactSchema,
  updateCompanySchema,
  updateContactSchema,
} from '../crm/crm.schemas.js';
import { ChangesService } from '../changes/changes.service.js';
import { ProblemsService } from '../problems/problems.service.js';
import { RoutingService } from '../routing/routing.service.js';
import {
  createCategorySchema,
  createGroupSchema,
  updateCategorySchema,
  updateGroupSchema,
} from '../routing/routing.schemas.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import {
  createTicketSchema,
  updateTicketSchema,
} from '../tickets/tickets.schemas.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { isStaff, usesDesk, type User } from '../users/user.js';
import { normalizeEmail } from '../users/normalize-email.js';
import { parseSheet, ParseError, type ImportFormat } from './parse.js';

export const IMPORT_TABLES = [
  'incidents',
  'requests',
  'problems',
  'changes',
  'assets',
  'companies',
  'contacts',
  'groups',
  'categories',
  'knowledge',
] as const;
export type ImportTable = (typeof IMPORT_TABLES)[number];

/** How a row finds the record it updates: by id, by its readable key (number, name, slug), or never. */
export const MATCH_MODES = ['sys_id', 'key', 'none'] as const;
export type MatchMode = (typeof MATCH_MODES)[number];

/** A field a column can fill. */
export interface ImportTarget {
  key: string;
  label: string;
  /** Needed to create a record. */
  required?: boolean;
  /** Only finds the record; never written. */
  matchOnly?: boolean;
  /** Other names a column may have, e.g. ServiceNow's short_description. */
  aliases?: string[];
}

export interface ImportRequest {
  format: ImportFormat;
  content: string;
  filename?: string;
  /** Column → target key ('' or missing: ignored). Without one, the suggested mapping is used. */
  mapping?: Record<string, string>;
  match: MatchMode;
  dryRun: boolean;
  /** Import the good rows when some have errors. */
  skipErrors: boolean;
  /** Email people about imported tickets, as if they were raised by hand. */
  notify: boolean;
}

export type RowAction = 'create' | 'update' | 'unchanged' | 'error';

export interface RowResult {
  /** 1-based, counting data rows only. */
  row: number;
  action: RowAction;
  /** The record: its number, name or slug. */
  ref?: string;
  message?: string;
}

/** A row worked out: what it would do, and the write that does it. */
interface Plan {
  action: Exclude<RowAction, 'error'>;
  ref?: string;
  message?: string;
  /** Claims a key in this file (a name or number), so two rows can't both make it. */
  claims?: string;
  write?: () => Promise<string>;
  /** Runs once every row is written, for what points at another row of the file. */
  after?: () => Promise<unknown>;
}

class RowError extends Error {}

const KEY_TARGET: Record<ImportTable, string> = {
  incidents: 'number',
  requests: 'number',
  problems: 'number',
  changes: 'number',
  assets: 'tag',
  companies: 'name',
  contacts: 'email',
  groups: 'name',
  categories: 'name',
  knowledge: 'slug',
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** P1–P4, or 1–4, or ServiceNow's "1 - Critical". */
function parsePriority(text: string) {
  const m = /^p?\s*([1-4])\b/i.exec(text.trim());
  if (!m) throw new RowError(`Priority “${text}” isn’t P1, P2, P3 or P4`);
  return `P${m[1]}` as 'P1' | 'P2' | 'P3' | 'P4';
}

function parseBool(text: string, label: string) {
  const t = text.trim().toLowerCase();
  if (['true', 'yes', 'y', '1'].includes(t)) return true;
  if (['false', 'no', 'n', '0'].includes(t)) return false;
  throw new RowError(`${label} “${text}” isn’t yes or no`);
}

/** The schema's first complaint, said plainly. */
function check<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new RowError(`${issue.path.join('.') || 'Row'}: ${issue.message}`);
  }
  return parsed.data;
}

/** The column that fills this field. */
const columnFor = (mapping: Record<string, string>, key: string) =>
  Object.keys(mapping).find((column) => mapping[column] === key);

/** Whether a stored value and an imported one are the same, ignoring empty vs missing and 3 vs "3". */
const asText = (v: unknown) =>
  v === null || v === undefined
    ? ''
    : typeof v === 'object'
      ? JSON.stringify(v)
      : String(v as string | number | boolean);
const same = (a: unknown, b: unknown) => asText(a) === asText(b);

/** A date and time from a file, as ISO text. Without a zone, it's taken in the server's. */
function parseMoment(text: string | undefined, label: string) {
  if (!text) return undefined;
  const at = new Date(text);
  if (Number.isNaN(at.getTime()))
    throw new RowError(
      `${label}: “${text}” isn’t a date and time, such as 2026-01-31 22:00`,
    );
  return at.toISOString();
}

/** The values a file gives that differ from the record's, for an update. Missing cells change nothing. */
function changed(
  row: { custom: Record<string, unknown> },
  values: Record<string, unknown>,
  custom: Record<string, unknown>,
) {
  const before = row as Record<string, unknown>;
  return {
    ...Object.fromEntries(
      Object.entries(values).filter(
        ([k, value]) => value !== undefined && !same(before[k], value),
      ),
    ),
    ...(Object.entries(custom).some(
      ([k, value]) => !same(row.custom[k], value),
    ) && { custom }),
  };
}

/**
 * Brings CSV and XML files into a table. Every row is written through the same service the screens
 * use, so access rules, required fields, routing and SLAs apply as usual; tickets send no emails
 * unless asked. A dry run says what each row would do without writing anything.
 */
@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
    private readonly ticketsService: TicketsService,
    private readonly routing: RoutingService,
    private readonly kb: KbService,
    private readonly problemsService: ProblemsService,
    private readonly changesService: ChangesService,
    private readonly assetsService: AssetsService,
    private readonly companiesService: CompaniesService,
    private readonly contactsService: ContactsService,
  ) {}

  /** What each table's columns can fill: its own fields, then the columns admins added. */
  targets(table: ImportTable): ImportTarget[] {
    const own = this.ownTargets(table);
    const taken = new Set(own.map((t) => t.key));
    const added = this.fields
      .fields(table)
      .filter((f) => !f.builtIn && f.active && !taken.has(f.key))
      .map((f): ImportTarget => ({ key: f.key, label: f.label }));
    return [...own, ...added];
  }

  private ownTargets(table: ImportTable): ImportTarget[] {
    const own: Record<ImportTable, ImportTarget[]> = {
      incidents: this.ticketTargets(false),
      requests: this.ticketTargets(true),
      problems: [
        { key: 'sys_id', label: 'Sys ID', matchOnly: true },
        { key: 'number', label: 'Number', matchOnly: true },
        {
          key: 'title',
          label: 'Title',
          required: true,
          aliases: ['short_description', 'subject', 'summary'],
        },
        { key: 'description', label: 'Description', aliases: ['details'] },
        { key: 'priority', label: 'Priority' },
        {
          key: 'root_cause',
          label: 'Root cause',
          aliases: ['cause', 'cause_notes'],
        },
        { key: 'workaround', label: 'Workaround', aliases: ['work_around'] },
        {
          key: 'assignment_group',
          label: 'Assignment group',
          aliases: ['group'],
        },
        { key: 'assigned_to', label: 'Assigned to', aliases: ['assignee'] },
      ],
      changes: [
        { key: 'sys_id', label: 'Sys ID', matchOnly: true },
        { key: 'number', label: 'Number', matchOnly: true },
        {
          key: 'title',
          label: 'Title',
          required: true,
          aliases: ['short_description', 'subject', 'summary'],
        },
        { key: 'type', label: 'Type' },
        {
          key: 'template',
          label: 'Template',
          aliases: ['standard_change_template'],
        },
        { key: 'description', label: 'Description', aliases: ['details'] },
        { key: 'risk', label: 'Risk' },
        { key: 'impact', label: 'Impact' },
        {
          key: 'services',
          label: 'Affected services',
          aliases: ['service', 'business_service'],
        },
        {
          key: 'planned_start',
          label: 'Planned start',
          aliases: ['start_date', 'start'],
        },
        {
          key: 'planned_end',
          label: 'Planned end',
          aliases: ['end_date', 'end'],
        },
        { key: 'implementation_plan', label: 'Implementation plan' },
        { key: 'backout_plan', label: 'Backout plan' },
        { key: 'test_plan', label: 'Test plan' },
        { key: 'override_reason', label: 'Override reason' },
        {
          key: 'assignment_group',
          label: 'Assignment group',
          aliases: ['group'],
        },
        { key: 'assigned_to', label: 'Assigned to', aliases: ['assignee'] },
      ],
      assets: [
        { key: 'sys_id', label: 'Sys ID', matchOnly: true },
        {
          key: 'tag',
          label: 'Asset tag',
          aliases: ['asset', 'asset_number', 'number'],
        },
        {
          key: 'name',
          label: 'Name',
          required: true,
          aliases: ['display_name', 'title'],
        },
        { key: 'class', label: 'Class', aliases: ['type', 'ci_class'] },
        { key: 'status', label: 'Status', aliases: ['install_status'] },
        {
          key: 'serial',
          label: 'Serial number',
          aliases: ['serial_no', 'sn'],
        },
        { key: 'owner', label: 'Owner', aliases: ['assigned_to', 'user'] },
        { key: 'support_group', label: 'Support group', aliases: ['group'] },
        ...this.companyTarget(),
        { key: 'location', label: 'Location' },
        { key: 'description', label: 'Description', aliases: ['notes'] },
      ],
      companies: [
        { key: 'sys_id', label: 'Sys ID', matchOnly: true },
        {
          key: 'name',
          label: 'Name',
          required: true,
          aliases: ['company', 'company_name', 'account_name', 'account'],
        },
        { key: 'status', label: 'Status', aliases: ['account_status'] },
        {
          key: 'website',
          label: 'Website',
          aliases: ['url', 'website_url', 'company_website'],
        },
        {
          key: 'domains',
          label: 'Email domains',
          aliases: ['domain', 'company_domain_name', 'email_domain'],
        },
        { key: 'industry', label: 'Industry' },
        {
          key: 'owner',
          label: 'Owner',
          aliases: ['company_owner', 'account_owner', 'owner_email'],
        },
        {
          key: 'part_of',
          label: 'Part of',
          aliases: ['parent', 'parent_account', 'parent_company'],
        },
        {
          key: 'address',
          label: 'Address',
          aliases: ['billing_address', 'street_address'],
        },
        { key: 'description', label: 'Description', aliases: ['notes'] },
      ],
      contacts: [
        { key: 'sys_id', label: 'Sys ID', matchOnly: true },
        { key: 'name', label: 'Name', aliases: ['full_name', 'contact_name'] },
        { key: 'first_name', label: 'First name', aliases: ['given_name'] },
        {
          key: 'last_name',
          label: 'Last name',
          aliases: ['surname', 'family_name'],
        },
        {
          key: 'email',
          label: 'Email',
          aliases: ['email_address', 'e_mail', 'primary_email'],
        },
        {
          key: 'phone',
          label: 'Phone',
          aliases: ['phone_number', 'mobile', 'mobile_phone', 'telephone'],
        },
        { key: 'job_title', label: 'Job title', aliases: ['title', 'role'] },
        {
          key: 'company',
          label: 'Company',
          aliases: ['company_name', 'account_name', 'associated_company'],
        },
        { key: 'account', label: 'Account', aliases: ['user_account'] },
        {
          key: 'no_email',
          label: 'Don’t email',
          aliases: ['dont_email', 'do_not_email', 'email_opt_out'],
        },
        {
          key: 'no_phone',
          label: 'Don’t call',
          aliases: ['dont_call', 'do_not_call', 'phone_opt_out'],
        },
        { key: 'active', label: 'Active' },
        { key: 'notes', label: 'Notes', aliases: ['description'] },
      ],
      groups: [
        { key: 'sys_id', label: 'Sys ID', matchOnly: true },
        { key: 'name', label: 'Name', required: true },
        { key: 'description', label: 'Description' },
        { key: 'email', label: 'Email' },
        { key: 'manager', label: 'Manager', aliases: ['manager_email'] },
      ],
      categories: [
        { key: 'sys_id', label: 'Sys ID', matchOnly: true },
        { key: 'name', label: 'Name', required: true },
        { key: 'description', label: 'Description' },
        {
          key: 'routes_to',
          label: 'Routes to group',
          aliases: ['group', 'default_group', 'assignment_group'],
        },
        { key: 'active', label: 'Active' },
      ],
      knowledge: [
        { key: 'sys_id', label: 'Sys ID', matchOnly: true },
        { key: 'slug', label: 'Slug', matchOnly: true },
        {
          key: 'title',
          label: 'Title',
          required: true,
          aliases: ['short_description'],
        },
        {
          key: 'body',
          label: 'Body',
          required: true,
          aliases: ['text', 'content', 'article'],
        },
        { key: 'status', label: 'Status', aliases: ['workflow_state'] },
        { key: 'category', label: 'Category' },
      ],
    };
    return own[table];
  }

  private ticketTargets(requests: boolean): ImportTarget[] {
    return [
      { key: 'sys_id', label: 'Sys ID', matchOnly: true },
      { key: 'number', label: 'Number', matchOnly: true },
      {
        key: 'title',
        label: 'Title',
        required: true,
        aliases: ['short_description', 'subject', 'summary'],
      },
      { key: 'description', label: 'Description', aliases: ['details'] },
      { key: 'priority', label: 'Priority' },
      {
        key: 'requester',
        label: 'Requester',
        aliases: [
          'caller',
          'caller_id',
          'requested_for',
          'opened_for',
          'requester_email',
        ],
      },
      { key: 'category', label: 'Category' },
      ...(requests
        ? [
            {
              key: 'catalog_item',
              label: 'Catalog item',
              aliases: ['cat_item', 'item'],
            },
          ]
        : []),
      {
        key: 'assignment_group',
        label: 'Assignment group',
        aliases: ['group'],
      },
      { key: 'assigned_to', label: 'Assigned to', aliases: ['assignee'] },
      ...this.companyTarget(),
      ...(this.access.inUse('contacts')
        ? [{ key: 'contact', label: 'Contact', aliases: ['contact_email'] }]
        : []),
    ];
  }

  /** Only where the workspace uses the CRM. */
  private companyTarget(): ImportTarget[] {
    return this.access.inUse('companies')
      ? [
          {
            key: 'company',
            label: 'Company',
            aliases: ['company_name', 'account_name', 'customer'],
          },
        ]
      : [];
  }

  /** Each column to the target with the same name, label or a known other name; each target once. */
  suggest(headers: string[], targets: ImportTarget[]) {
    const used = new Set<string>();
    return Object.fromEntries(
      headers.map((h) => {
        const n = norm(h);
        const hit = targets.find(
          (t) =>
            !used.has(t.key) &&
            [t.key, t.label, ...(t.aliases ?? [])].some(
              (name) => norm(name) === n,
            ),
        );
        if (hit) used.add(hit.key);
        return [h, hit?.key ?? ''];
      }),
    );
  }

  async run(user: User, table: ImportTable, req: ImportRequest) {
    if (!usesDesk(user)) throw new ForbiddenException('Only the desk imports files');
    if (
      !this.access.can(user, table, 'create') &&
      !this.access.can(user, table, 'write')
    ) {
      throw new ForbiddenException('You can’t add to or change this table');
    }
    let sheet;
    try {
      sheet = parseSheet(req.format, req.content);
    } catch (e) {
      if (e instanceof ParseError) throw new BadRequestException(e.message);
      throw e;
    }
    const targets = this.targets(table);
    if (table === 'assets')
      targets.push(
        ...(await this.assetsService.classFields()).map((f) => ({
          key: `class_${f.key}`,
          label: f.label,
        })),
      );
    const mapping = req.mapping
      ? this.checkMapping(req.mapping, sheet.headers, targets)
      : this.suggest(sheet.headers, targets);
    const lookups = new Lookups(this.db);
    const nameColumn = columnFor(mapping, 'name');
    if (nameColumn)
      for (const cells of sheet.rows)
        lookups.inFile.add((cells[nameColumn] ?? '').trim().toLowerCase());
    const claimed = new Map<string, number>();

    const planned: { row: number; plan?: Plan; error?: string }[] = [];
    for (const [i, cells] of sheet.rows.entries()) {
      const row = i + 1;
      const values: Record<string, string> = {};
      for (const [column, key] of Object.entries(mapping))
        if (key && cells[column]?.trim()) values[key] = cells[column].trim();
      try {
        const plan = await this.plan(user, table, values, req, lookups);
        if (plan.claims) {
          const first = claimed.get(plan.claims);
          if (first)
            throw new RowError(
              `Row ${first} already has ${plan.ref ?? 'this record'}`,
            );
          claimed.set(plan.claims, row);
        }
        planned.push({ row, plan });
      } catch (e) {
        planned.push({ row, error: this.message(e) });
      }
    }

    const failedPlans = planned.filter((p) => p.error).length;
    if (!req.dryRun && failedPlans && !req.skipErrors) {
      throw new BadRequestException(
        `${failedPlans} ${failedPlans === 1 ? 'row has an error' : 'rows have errors'}. Fix the file, or choose to skip those rows.`,
      );
    }

    const rows: RowResult[] = [];
    for (const { row, plan, error } of planned) {
      if (!plan) {
        rows.push({ row, action: 'error', message: error });
        continue;
      }
      if (req.dryRun || !plan.write) {
        rows.push({
          row,
          action: plan.action,
          ref: plan.ref,
          message: plan.message,
        });
        continue;
      }
      // Each row is its own write: one that fails doesn't undo the ones before it.
      try {
        rows.push({
          row,
          action: plan.action,
          ref: await plan.write(),
          message: plan.message,
        });
      } catch (e) {
        rows.push({
          row,
          action: 'error',
          ref: plan.ref,
          message: this.message(e),
        });
      }
    }

    if (!req.dryRun)
      for (const { row, plan } of planned) {
        const result = rows.find((r) => r.row === row)!;
        if (!plan?.after || result.action === 'error') continue;
        try {
          await plan.after();
          if (result.action === 'unchanged') result.action = 'update';
        } catch (e) {
          // The row itself is in: only what it points at isn't set.
          result.message = this.message(e);
        }
      }

    const counts: ImportCounts = {
      created: rows.filter((r) => r.action === 'create').length,
      updated: rows.filter((r) => r.action === 'update').length,
      unchanged: rows.filter((r) => r.action === 'unchanged').length,
      failed: rows.filter((r) => r.action === 'error').length,
    };
    let importId: string | undefined;
    if (!req.dryRun) {
      const [saved] = await this.db
        .insert(dataImports)
        .values({
          orgId: orgId(),
          table,
          filename: (req.filename ?? '').slice(0, 200),
          format: req.format,
          actorId: user.id,
          counts,
          // Not contacts: erasing one would leave its name here.
          created: rows
            .filter(
              (r) => table !== 'contacts' && r.action === 'create' && r.ref,
            )
            .map((r) => r.ref!)
            .slice(0, 500),
          errors: rows
            .filter((r) => r.action === 'error')
            .map((r) => ({ row: r.row, message: r.message ?? '' }))
            .slice(0, 200),
        })
        .returning({ id: dataImports.id });
      importId = saved.id;
    }
    return {
      headers: sheet.headers,
      mapping,
      targets,
      keyField: KEY_TARGET[table],
      match: req.match,
      rows,
      counts,
      dryRun: req.dryRun,
      importId,
    };
  }

  /** The workspace's recent imports, newest first, into the tables this person sees: each names its records. */
  async history(user: User) {
    if (!usesDesk(user)) throw new ForbiddenException('Only the desk imports files');
    const tables = IMPORT_TABLES.filter((t) => this.access.can(user, t, 'read'));
    return this.db
      .select({
        id: dataImports.id,
        table: dataImports.table,
        filename: dataImports.filename,
        format: dataImports.format,
        counts: dataImports.counts,
        created: dataImports.created,
        errors: dataImports.errors,
        createdAt: dataImports.createdAt,
        actorName: users.name,
      })
      .from(dataImports)
      .innerJoin(users, eq(users.id, dataImports.actorId))
      .where(and(inOrg(dataImports.orgId), inArray(dataImports.table, tables)))
      .orderBy(desc(dataImports.createdAt))
      .limit(50);
  }

  private checkMapping(
    mapping: Record<string, string>,
    headers: string[],
    targets: ImportTarget[],
  ) {
    const keys = new Set(targets.map((t) => t.key));
    const seen = new Set<string>();
    for (const [column, key] of Object.entries(mapping)) {
      if (!headers.includes(column))
        throw new BadRequestException(`The file has no column “${column}”`);
      if (!key) continue;
      if (!keys.has(key))
        throw new BadRequestException(`“${key}” isn’t a field of this table`);
      if (seen.has(key))
        throw new BadRequestException(
          `Two columns fill “${targets.find((t) => t.key === key)?.label}”`,
        );
      seen.add(key);
    }
    return Object.fromEntries(headers.map((h) => [h, mapping[h] ?? '']));
  }

  private message(e: unknown) {
    if (e instanceof RowError) return e.message;
    if (e instanceof HttpException) {
      const body = e.getResponse();
      const msg =
        typeof body === 'object' && body && 'message' in body
          ? (body as { message: unknown }).message
          : e.message;
      return Array.isArray(msg) ? msg.join('; ') : String(msg);
    }
    this.logger.error(
      'Import row failed',
      e instanceof Error ? e.stack : String(e),
    );
    return 'This row couldn’t be saved';
  }

  /** The values for the columns admins added, typed as each field expects. */
  private custom(table: ImportTable, values: Record<string, string>) {
    const out: Record<string, unknown> = {};
    const own = new Set(this.ownTargets(table).map((t) => t.key));
    for (const field of this.fields
      .fields(table)
      .filter((f) => !f.builtIn && f.active)) {
      const text = values[field.key];
      if (text === undefined || own.has(field.key)) continue;
      if (field.type === 'number') {
        const n = Number(text);
        if (!Number.isFinite(n))
          throw new RowError(`${field.label} “${text}” isn’t a number`);
        out[field.key] = n;
      } else if (field.type === 'checkbox')
        out[field.key] = parseBool(text, field.label);
      else out[field.key] = text;
    }
    return out;
  }

  private plan(
    user: User,
    table: ImportTable,
    v: Record<string, string>,
    req: ImportRequest,
    lookups: Lookups,
  ): Promise<Plan> {
    switch (table) {
      case 'incidents':
      case 'requests':
        return this.planTicket(user, table, v, req, lookups);
      case 'problems':
        return this.planProblem(user, v, req, lookups);
      case 'changes':
        return this.planChange(user, v, req, lookups);
      case 'assets':
        return this.planAsset(user, v, req, lookups);
      case 'companies':
        return this.planCompany(user, v, req, lookups);
      case 'contacts':
        return this.planContact(user, v, req, lookups);
      case 'groups':
        return this.planGroup(user, v, req, lookups);
      case 'categories':
        return this.planCategory(user, v, req, lookups);
      case 'knowledge':
        return this.planArticle(user, v, req, lookups);
    }
  }

  private async planTicket(
    user: User,
    table: 'incidents' | 'requests',
    v: Record<string, string>,
    req: ImportRequest,
    l: Lookups,
  ): Promise<Plan> {
    const type = table === 'incidents' ? 'incident' : 'service_request';
    const custom = this.custom(table, v);
    const priority = v.priority ? parsePriority(v.priority) : undefined;
    const categoryId = v.category ? await l.category(v.category) : undefined;
    const assignedGroupId = v.assignment_group
      ? await l.group(v.assignment_group)
      : undefined;
    const assigneeId = v.assigned_to ? await l.staff(v.assigned_to) : undefined;
    const company = v.company ? await l.company(v.company) : undefined;
    const contactId = v.contact ? await l.contact(v.contact) : undefined;
    const quiet = !req.notify;

    const key =
      req.match === 'sys_id'
        ? v.sys_id
        : req.match === 'key'
          ? v.number?.toUpperCase()
          : undefined;
    if (key) {
      const [ticket] = await this.db
        .select()
        .from(tickets)
        .where(
          and(
            inOrg(tickets.orgId),
            eq(tickets.type, type),
            req.match === 'sys_id'
              ? eq(tickets.id, key)
              : eq(tickets.number, key),
          ),
        );
      if (!ticket)
        throw new RowError(
          req.match === 'sys_id'
            ? `No ${type === 'incident' ? 'incident' : 'request'} has this Sys ID here`
            : `No ${key} here`,
        );
      if (
        !(await this.access.canTicket(user, 'write', {
          ...ticket,
          approverIds: [],
        }))
      )
        throw new RowError(`You can’t change ${ticket.number}`);
      const dto = check(updateTicketSchema, {
        ...(priority && priority !== ticket.priority && { priority }),
        ...(categoryId && categoryId !== ticket.categoryId && { categoryId }),
        ...(assignedGroupId &&
          assignedGroupId !== ticket.assignedGroupId && { assignedGroupId }),
        ...(assigneeId && assigneeId !== ticket.assigneeId && { assigneeId }),
        ...(company && company !== ticket.companyId && { company }),
        ...(contactId && contactId !== ticket.contactId && { contactId }),
        ...(Object.entries(custom).some(
          ([k, value]) => !same(ticket.custom[k], value),
        ) && { custom }),
      });
      const kept =
        (v.title && v.title !== ticket.title) ||
        (v.description && v.description !== ticket.description)
          ? 'Title and description stay as they are on existing tickets.'
          : undefined;
      if (!Object.keys(dto).length)
        return {
          action: 'unchanged',
          ref: ticket.number,
          message: kept,
          claims: ticket.number,
        };
      return {
        action: 'update',
        ref: ticket.number,
        message: kept,
        claims: ticket.number,
        write: async () => (
          await this.ticketsService.update(user, ticket.id, dto, { quiet }),
          ticket.number
        ),
      };
    }

    if (!this.access.can(user, table, 'create'))
      throw new RowError(`You can’t create ${table}`);
    const catalogItemId = v.catalog_item
      ? await l.catalogItem(v.catalog_item)
      : undefined;
    const requesterId = v.requester ? await l.person(v.requester) : undefined;
    const dto = check(createTicketSchema, {
      type,
      title: v.title,
      description: v.description,
      priority,
      categoryId,
      catalogItemId,
      requesterId,
      company,
      contactId,
      custom,
    });
    this.fields.prepare(table, {
      values: {
        title: dto.title,
        description: dto.description,
        priority: dto.priority ?? 'P3',
        category: dto.categoryId ?? null,
      },
      custom: dto.custom,
      state: 'new',
      scope: 'create',
    });
    return {
      action: 'create',
      // Until it's saved it has no number: its title says which row it is.
      ref: v.number ? `${dto.title} (was ${v.number})` : dto.title,
      write: async () => {
        const created = await this.ticketsService.create(user, dto, { quiet });
        if (assignedGroupId || assigneeId) {
          await this.ticketsService.update(
            user,
            created.id,
            {
              ...(assignedGroupId &&
                assignedGroupId !== created.group?.id && { assignedGroupId }),
              ...(assigneeId && { assigneeId }),
            },
            { quiet },
          );
        }
        return created.number;
      },
    };
  }

  private async planProblem(
    user: User,
    v: Record<string, string>,
    req: ImportRequest,
    l: Lookups,
  ): Promise<Plan> {
    const custom = this.custom('problems', v);
    const values = {
      title: v.title,
      description: v.description,
      priority: v.priority ? parsePriority(v.priority) : undefined,
      rootCause: v.root_cause,
      workaround: v.workaround,
      assignedGroupId: v.assignment_group
        ? await l.group(v.assignment_group)
        : undefined,
      assigneeId: v.assigned_to
        ? await l.staff(
            v.assigned_to,
            (p) => this.access.can(p, 'problems', 'write'),
            'can’t work on problems',
          )
        : undefined,
    };
    const key = this.recordKey(req, v);
    if (key) {
      const [row] = await this.db
        .select()
        .from(problems)
        .where(
          and(
            inOrg(problems.orgId),
            req.match === 'sys_id'
              ? eq(problems.id, key)
              : eq(problems.number, key),
          ),
        );
      if (!row)
        throw new RowError(
          req.match === 'sys_id'
            ? 'No problem has this Sys ID here'
            : `No ${key} here`,
        );
      if (!this.access.can(user, 'problems', 'write'))
        throw new RowError('You can’t change problems');
      const dto = check(updateProblemSchema, changed(row, values, custom));
      if (!Object.keys(dto).length)
        return { action: 'unchanged', ref: row.number, claims: row.number };
      return {
        action: 'update',
        ref: row.number,
        claims: row.number,
        write: async () =>
          (await this.problemsService.update(user, row.id, dto)).number,
      };
    }
    if (!this.access.can(user, 'problems', 'create'))
      throw new RowError('You can’t create problems');
    const { rootCause, workaround, ...fresh } = values;
    const dto = check(createProblemSchema, { ...fresh, custom });
    const later = check(updateProblemSchema, {
      ...(rootCause && { rootCause }),
      ...(workaround && { workaround }),
    });
    return {
      action: 'create',
      ref: v.number ? `${dto.title} (was ${v.number})` : dto.title,
      write: async () => {
        const created = await this.problemsService.create(user, dto);
        if (Object.keys(later).length)
          await this.problemsService.update(user, created.id, later);
        return created.number;
      },
    };
  }

  private async planChange(
    user: User,
    v: Record<string, string>,
    req: ImportRequest,
    l: Lookups,
  ): Promise<Plan> {
    const custom = this.custom('changes', v);
    const values = {
      title: v.title,
      type: v.type?.toLowerCase(),
      description: v.description,
      risk: v.risk?.toLowerCase(),
      impact: v.impact?.toLowerCase(),
      services: v.services
        ?.split(/[;,\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
      plannedStart: parseMoment(v.planned_start, 'Planned start'),
      plannedEnd: parseMoment(v.planned_end, 'Planned end'),
      implementationPlan: v.implementation_plan,
      backoutPlan: v.backout_plan,
      testPlan: v.test_plan,
      overrideReason: v.override_reason,
      assignedGroupId: v.assignment_group
        ? await l.group(v.assignment_group)
        : undefined,
      assigneeId: v.assigned_to
        ? await l.staff(
            v.assigned_to,
            (p) => this.access.can(p, 'changes', 'write'),
            'can’t work on changes',
          )
        : undefined,
    };
    const key = this.recordKey(req, v);
    if (key) {
      const [row] = await this.db
        .select()
        .from(changes)
        .where(
          and(
            inOrg(changes.orgId),
            req.match === 'sys_id'
              ? eq(changes.id, key)
              : eq(changes.number, key),
          ),
        );
      if (!row)
        throw new RowError(
          req.match === 'sys_id'
            ? 'No change has this Sys ID here'
            : `No ${key} here`,
        );
      if (!this.access.can(user, 'changes', 'write'))
        throw new RowError('You can’t change changes');
      const asText = {
        ...row,
        plannedStart: row.plannedStart?.toISOString(),
        plannedEnd: row.plannedEnd?.toISOString(),
      };
      const dto = check(updateChangeSchema, changed(asText, values, custom));
      if (!Object.keys(dto).length)
        return { action: 'unchanged', ref: row.number, claims: row.number };
      return {
        action: 'update',
        ref: row.number,
        claims: row.number,
        write: async () =>
          (await this.changesService.update(user, row.id, dto)).number,
      };
    }
    if (!this.access.can(user, 'changes', 'create'))
      throw new RowError('You can’t create changes');
    let templateId: string | undefined;
    if (v.template && (values.type ?? 'standard') === 'standard') {
      const [template] = await this.db
        .select({ id: changeTemplates.id, approved: changeTemplates.approved })
        .from(changeTemplates)
        .where(
          and(
            inOrg(changeTemplates.orgId),
            sql`lower(${changeTemplates.name}) = lower(${v.template})`,
          ),
        );
      if (!template?.approved)
        throw new RowError(`No approved template called ${v.template}`);
      templateId = template.id;
      values.type = 'standard';
    } else if (values.type === 'standard')
      throw new RowError('A standard change needs its template’s name');
    const dto = check(createChangeSchema, { ...values, templateId, custom });
    return {
      action: 'create',
      ref: v.number ? `${dto.title} (was ${v.number})` : dto.title,
      write: async () => (await this.changesService.create(user, dto)).number,
    };
  }

  private async planAsset(
    user: User,
    v: Record<string, string>,
    req: ImportRequest,
    l: Lookups,
  ): Promise<Plan> {
    const attributes = Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => k.startsWith('class_'))
        .map(([k, value]) => [k.slice('class_'.length), value]),
    );
    const custom = this.custom('assets', v);
    const values = {
      tag: v.tag,
      name: v.name,
      classId: v.class ? await l.assetClass(v.class) : undefined,
      status: v.status?.toLowerCase().replace(/[ -]+/g, '_'),
      serial: v.serial,
      ownerId: v.owner ? await l.person(v.owner) : undefined,
      supportGroupId: v.support_group
        ? await l.group(v.support_group)
        : undefined,
      location: v.location,
      description: v.description,
    };
    const company = v.company ? await l.company(v.company) : undefined;
    const match =
      req.match === 'sys_id' && v.sys_id
        ? eq(assets.id, v.sys_id)
        : req.match === 'key' && v.tag
          ? sql`lower(${assets.tag}) = lower(${v.tag})`
          : null;
    const [row] = match
      ? await this.db
          .select()
          .from(assets)
          .where(and(inOrg(assets.orgId), match))
      : [];
    if (row) {
      if (!this.access.can(user, 'assets', 'write'))
        throw new RowError('You can’t change assets');
      const different = Object.fromEntries(
        Object.entries(attributes).filter(
          ([k, value]) => !same(row.attributes[k], value),
        ),
      );
      // The tag that matched may be written in other capitals: it stays as it is.
      const { tag, ...rest } = values;
      const dto = check(updateAssetSchema, {
        ...changed(row, rest, custom),
        ...(tag && tag.toLowerCase() !== row.tag.toLowerCase() && { tag }),
        ...(Object.keys(different).length && { attributes: different }),
        ...(company && company !== row.companyId && { company }),
      });
      const claims = `id:${row.id}`;
      if (!Object.keys(dto).length)
        return { action: 'unchanged', ref: row.tag, claims };
      return {
        action: 'update',
        ref: row.tag,
        claims,
        write: async () =>
          (await this.assetsService.update(user, row.id, dto)).tag,
      };
    }
    if (req.match === 'sys_id' && v.sys_id)
      throw new RowError('No asset has this Sys ID here');
    if (!this.access.can(user, 'assets', 'create'))
      throw new RowError('You can’t create assets');
    if (!values.classId) throw new RowError('Class is required');
    if (v.tag && req.match !== 'key') {
      const [taken] = await this.db
        .select({ id: assets.id })
        .from(assets)
        .where(
          and(inOrg(assets.orgId), sql`lower(${assets.tag}) = lower(${v.tag})`),
        );
      if (taken)
        throw new RowError(
          `An asset with the tag ${v.tag} already exists: match rows by tag to update it`,
        );
    }
    const dto = check(createAssetSchema, {
      ...values,
      company,
      attributes,
      custom,
    });
    return {
      action: 'create',
      ref: dto.tag ?? dto.name,
      claims: dto.tag && `tag:${dto.tag.toLowerCase()}`,
      write: async () => (await this.assetsService.create(user, dto)).tag,
    };
  }

  /** Companies are matched by name: their numbers mean another company in another workspace. */
  private async planCompany(
    user: User,
    v: Record<string, string>,
    req: ImportRequest,
    l: Lookups,
  ): Promise<Plan> {
    const custom = this.custom('companies', v);
    const parent = v.part_of ? await l.companyOrNull(v.part_of) : null;
    if (v.part_of && !parent && !l.inFile.has(v.part_of.toLowerCase()))
      throw new RowError(`No company called ${v.part_of} here or in this file`);
    const values = {
      name: v.name,
      status: v.status?.toLowerCase(),
      website: v.website,
      domains: v.domains?.split(/[;,\s]+/).filter(Boolean),
      industry: v.industry,
      ownerId: v.owner ? await l.person(v.owner) : undefined,
      address: v.address,
      description: v.description,
    };
    // One further down the file has no id yet: it's set once every row is in.
    const setParent = (id: () => string) =>
      v.part_of && !parent
        ? async () => {
            const [above] = await this.companiesService.named(v.part_of);
            if (!above)
              throw new RowError(
                `${v.part_of} wasn’t imported, so “Part of” isn’t set`,
              );
            await this.companiesService.update(user, id(), {
              parent: above.id,
            });
          }
        : undefined;
    const found =
      req.match === 'sys_id' && v.sys_id
        ? await this.db
            .select()
            .from(companies)
            .where(and(inOrg(companies.orgId), eq(companies.id, v.sys_id)))
        : req.match === 'key' && v.name
          ? await this.companiesService.named(v.name)
          : [];
    if (found.length > 1)
      throw new RowError(
        `${found.length} companies are called ${v.name}: match rows by Sys ID`,
      );
    const [row] = found;
    if (row) {
      if (!this.access.can(user, 'companies', 'write'))
        throw new RowError('You can’t change companies');
      const { name, ...rest } = values;
      const read = check(updateCompanySchema, { ...rest, custom });
      const { custom: _c, ...clean } = read;
      const dto = {
        ...changed(row, clean, custom),
        // The name that matched may be written in other capitals: it stays as it is.
        ...(name && name.toLowerCase() !== row.name.toLowerCase() && { name }),
        ...(parent && parent !== row.parentId && { parent }),
      };
      const after = setParent(() => row.id);
      const claims = `id:${row.id}`;
      if (!Object.keys(dto).length)
        return { action: 'unchanged', ref: row.name, claims, after };
      return {
        action: 'update',
        ref: row.name,
        claims,
        write: async () =>
          (await this.companiesService.update(user, row.id, dto)).name,
        after,
      };
    }
    if (req.match === 'sys_id' && v.sys_id)
      throw new RowError('No company has this Sys ID here');
    if (!this.access.can(user, 'companies', 'create'))
      throw new RowError('You can’t create companies');
    if (!v.name) throw new RowError('Name is required');
    const dto = check(createCompanySchema, {
      ...values,
      custom,
      ...(parent && { parent }),
    });
    const [like] = await this.companiesService.similar(user, {
      name: dto.name,
      domains: (dto.domains ?? []).join(),
    });
    let id = '';
    return {
      action: 'create',
      ref: dto.name,
      message: like && `Like ${like.name} (${like.number}), here already`,
      claims:
        req.match === 'key' ? `name:${dto.name.toLowerCase()}` : undefined,
      write: async () => {
        const made = await this.companiesService.create(user, dto);
        id = made.id;
        return made.name;
      },
      after: setParent(() => id),
    };
  }

  private async planContact(
    user: User,
    v: Record<string, string>,
    req: ImportRequest,
    l: Lookups,
  ): Promise<Plan> {
    const custom = this.custom('contacts', v);
    const flag = (key: string, label: string) =>
      v[key] === undefined ? undefined : parseBool(v[key], label);
    const values = {
      name:
        v.name ??
        ([v.first_name, v.last_name].filter(Boolean).join(' ') || undefined),
      email: v.email,
      phone: v.phone,
      jobTitle: v.job_title,
      userId: v.account ? await l.person(v.account) : undefined,
      noEmail: flag('no_email', 'Don’t email'),
      noPhone: flag('no_phone', 'Don’t call'),
      active: flag('active', 'Active'),
      notes: v.notes,
    };
    const company = v.company ? await l.company(v.company) : undefined;
    const found =
      req.match === 'sys_id' && v.sys_id
        ? await this.db
            .select()
            .from(contacts)
            .where(and(inOrg(contacts.orgId), eq(contacts.id, v.sys_id)))
        : req.match === 'key' && v.email
          ? await this.contactsService.withEmail(v.email)
          : [];
    if (found.length > 1)
      throw new RowError(
        `${found.length} contacts have this email: match rows by Sys ID`,
      );
    const [row] = found;
    if (row) {
      if (!this.access.can(user, 'contacts', 'write'))
        throw new RowError('You can’t change contacts');
      const { custom: _c, ...clean } = check(updateContactSchema, values);
      const dto = {
        ...changed(row, clean, custom),
        ...(company && company !== row.companyId && { company }),
      };
      const claims = `id:${row.id}`;
      if (!Object.keys(dto).length)
        return { action: 'unchanged', ref: row.name, claims };
      return {
        action: 'update',
        ref: row.name,
        claims,
        write: async () =>
          (await this.contactsService.update(user, row.id, dto)).name,
      };
    }
    if (req.match === 'sys_id' && v.sys_id)
      throw new RowError('No contact has this Sys ID here');
    if (!this.access.can(user, 'contacts', 'create'))
      throw new RowError('You can’t create contacts');
    if (!values.name) throw new RowError('Name is required');
    const dto = check(createContactSchema, { ...values, custom, company });
    const twin =
      dto.email && req.match !== 'key'
        ? (await this.contactsService.withEmail(dto.email)).length
        : 0;
    return {
      action: 'create',
      ref: dto.name,
      message: !dto.email
        ? 'No email, so an earlier copy can’t be found'
        : twin
          ? 'A contact here has this email already'
          : undefined,
      claims:
        dto.email && req.match === 'key' ? `email:${dto.email}` : undefined,
      write: async () => (await this.contactsService.create(user, dto)).name,
    };
  }

  /** What a numbered record's row is matched by: its Sys ID or number, as the import asks. */
  private recordKey(req: ImportRequest, v: Record<string, string>) {
    if (req.match === 'sys_id') return v.sys_id;
    return req.match === 'key' ? v.number?.toUpperCase() : undefined;
  }

  private async planGroup(
    user: User,
    v: Record<string, string>,
    req: ImportRequest,
    l: Lookups,
  ): Promise<Plan> {
    const custom = this.custom('groups', v);
    const managerId = v.manager ? await l.staff(v.manager) : undefined;
    const existing = await this.find(groups, req.match, v.sys_id, v.name);
    if (existing) {
      if (!this.access.can(user, 'groups', 'write'))
        throw new RowError('You can’t change groups');
      const dto = check(updateGroupSchema, {
        ...(v.name && v.name !== existing.name && { name: v.name }),
        ...(v.description !== undefined &&
          !same(v.description, existing.description) && {
            description: v.description,
          }),
        ...(v.email !== undefined &&
          !same(v.email, existing.email) && { email: v.email }),
        ...(managerId && managerId !== existing.managerId && { managerId }),
        ...(Object.entries(custom).some(
          ([k, value]) => !same(existing.custom[k], value),
        ) && { custom }),
      });
      if (!Object.keys(dto).length)
        return {
          action: 'unchanged',
          ref: existing.name,
          claims: `id:${existing.id}`,
        };
      return {
        action: 'update',
        ref: existing.name,
        claims: `id:${existing.id}`,
        write: async () =>
          (await this.routing.updateGroup(user.id, existing.id, dto)).name,
      };
    }
    if (!this.access.can(user, 'groups', 'create'))
      throw new RowError('You can’t create groups');
    const dto = check(createGroupSchema, {
      name: v.name,
      description: v.description,
      email: v.email,
      managerId,
      custom,
    });
    if (await l.groupOrNull(dto.name))
      throw new RowError(
        `A group called ${dto.name} already exists: match rows by name to update it`,
      );
    return {
      action: 'create',
      ref: dto.name,
      claims: `name:${dto.name.toLowerCase()}`,
      write: async () => (await this.routing.createGroup(user.id, dto)).name,
    };
  }

  private async planCategory(
    user: User,
    v: Record<string, string>,
    req: ImportRequest,
    l: Lookups,
  ): Promise<Plan> {
    const custom = this.custom('categories', v);
    const defaultGroupId = v.routes_to ? await l.group(v.routes_to) : undefined;
    const active =
      v.active !== undefined ? parseBool(v.active, 'Active') : undefined;
    const existing = await this.find(categories, req.match, v.sys_id, v.name);
    if (existing) {
      if (!this.access.can(user, 'categories', 'write'))
        throw new RowError('You can’t change categories');
      const dto = check(updateCategorySchema, {
        ...(v.name && v.name !== existing.name && { name: v.name }),
        ...(v.description !== undefined &&
          !same(v.description, existing.description) && {
            description: v.description,
          }),
        ...(defaultGroupId &&
          defaultGroupId !== existing.defaultGroupId && { defaultGroupId }),
        ...(active !== undefined && active !== existing.active && { active }),
        ...(Object.entries(custom).some(
          ([k, value]) => !same(existing.custom[k], value),
        ) && { custom }),
      });
      if (!Object.keys(dto).length)
        return {
          action: 'unchanged',
          ref: existing.name,
          claims: `id:${existing.id}`,
        };
      return {
        action: 'update',
        ref: existing.name,
        claims: `id:${existing.id}`,
        write: async () =>
          (await this.routing.updateCategory(user.id, existing.id, dto)).name,
      };
    }
    if (!this.access.can(user, 'categories', 'create'))
      throw new RowError('You can’t create categories');
    const dto = check(createCategorySchema, {
      name: v.name,
      description: v.description,
      defaultGroupId,
      custom,
    });
    if (await l.categoryOrNull(dto.name))
      throw new RowError(
        `A category called ${dto.name} already exists: match rows by name to update it`,
      );
    return {
      action: 'create',
      ref: dto.name,
      claims: `name:${dto.name.toLowerCase()}`,
      write: async () => {
        const created = await this.routing.createCategory(user.id, dto);
        if (active === false)
          await this.routing.updateCategory(user.id, created.id, { active });
        return created.name;
      },
    };
  }

  private async planArticle(
    user: User,
    v: Record<string, string>,
    req: ImportRequest,
    l: Lookups,
  ): Promise<Plan> {
    const custom = this.custom('knowledge', v);
    const categoryId = v.category ? await l.category(v.category) : undefined;
    const status = v.status
      ? (v.status.toLowerCase() as 'draft' | 'published' | 'archived')
      : undefined;
    const key =
      req.match === 'sys_id'
        ? v.sys_id
        : req.match === 'key'
          ? v.slug
          : undefined;
    if (key) {
      const [article] = await this.db
        .select()
        .from(kbArticles)
        .where(
          and(
            inOrg(kbArticles.orgId),
            req.match === 'sys_id'
              ? eq(kbArticles.id, key)
              : eq(kbArticles.slug, key),
          ),
        );
      if (!article)
        throw new RowError(
          req.match === 'sys_id'
            ? 'No article has this Sys ID here'
            : `No article ${key} here`,
        );
      if (!this.access.can(user, 'knowledge', 'write'))
        throw new RowError('You can’t change articles');
      const dto = check(updateArticleSchema, {
        ...(v.title && v.title !== article.title && { title: v.title }),
        ...(v.body && v.body !== article.body && { body: v.body }),
        ...(categoryId && categoryId !== article.categoryId && { categoryId }),
        ...(status && status !== article.status && { status }),
        ...(Object.entries(custom).some(
          ([k, value]) => !same(article.custom[k], value),
        ) && { custom }),
      });
      if (!Object.keys(dto).length)
        return { action: 'unchanged', ref: article.slug, claims: article.slug };
      return {
        action: 'update',
        ref: article.slug,
        claims: article.slug,
        write: async () => (
          await this.kb.update(user, article.slug, dto),
          article.slug
        ),
      };
    }
    if (!this.access.can(user, 'knowledge', 'create'))
      throw new RowError('You can’t create articles');
    const dto = check(createArticleSchema, {
      title: v.title,
      body: v.body,
      categoryId,
      status,
      custom,
    });
    return {
      action: 'create',
      ref: dto.title,
      write: async () => (await this.kb.create(user, dto)).slug,
    };
  }

  /** A group or category by id, or by name when matching by key. */
  private async find<T extends typeof groups | typeof categories>(
    table: T,
    match: MatchMode,
    id?: string,
    name?: string,
  ) {
    if (match === 'none') return undefined;
    const key = match === 'sys_id' ? id : name;
    if (!key) return undefined;
    const [row] = await this.db
      .select()
      .from(table as typeof groups)
      .where(
        and(
          inOrg(table.orgId),
          match === 'sys_id'
            ? eq(table.id, key)
            : sql`lower(${table.name}) = lower(${key})`,
        ),
      );
    if (!row && match === 'sys_id')
      throw new RowError('Nothing has this Sys ID here');
    return row as T['$inferSelect'] | undefined;
  }
}

/** Names and emails to ids, looked up once per import. */
class Lookups {
  private cache = new Map<string, string | null>();
  /** The names the file's own rows have, in lower case. */
  readonly inFile = new Set<string>();

  constructor(private readonly db: Db) {}

  private async once(
    key: string,
    find: () => Promise<string | null | undefined>,
  ) {
    if (!this.cache.has(key)) this.cache.set(key, (await find()) ?? null);
    return this.cache.get(key) ?? null;
  }

  private async user(email: string) {
    const normalized = normalizeEmail(email);
    return this.once(`user:${normalized}`, async () => {
      const [row] = await this.db
        .select({ id: users.id, active: users.active, roles: users.roles })
        .from(users)
        .where(and(inOrg(users.orgId), eq(users.email, normalized)));
      return row?.active ? `${row.id}|${row.roles.join(',')}` : null;
    });
  }

  /** Anyone active, e.g. a requester. */
  async person(email: string) {
    const hit = await this.user(email);
    if (!hit) throw new RowError(`No active person with the email ${email}`);
    return hit.split('|')[0];
  }

  /** An active agent, manager or admin, or whoever else may have the work, e.g. an assignee. */
  async staff(
    email: string,
    may: (person: Pick<User, 'orgId' | 'roles'>) => boolean = isStaff,
    what = 'isn’t staff',
  ) {
    const hit = await this.user(email);
    if (!hit) throw new RowError(`No active person with the email ${email}`);
    const [id, roles] = hit.split('|');
    if (!may({ orgId: orgId(), roles: roles.split(',') as User['roles'] }))
      throw new RowError(`${email} ${what}`);
    return id;
  }

  groupOrNull(name: string) {
    return this.once(`group:${name.toLowerCase()}`, async () => {
      const [row] = await this.db
        .select({ id: groups.id })
        .from(groups)
        .where(
          and(inOrg(groups.orgId), sql`lower(${groups.name}) = lower(${name})`),
        );
      return row?.id;
    });
  }

  /** Null when there's none: two with the same name can't be told apart. */
  companyOrNull(name: string) {
    return this.once(`company:${name.toLowerCase()}`, async () => {
      const rows = await this.db
        .select({ id: companies.id })
        .from(companies)
        .where(
          and(
            inOrg(companies.orgId),
            sql`lower(${companies.name}) = lower(${name})`,
          ),
        );
      if (rows.length > 1)
        throw new RowError(`${rows.length} companies are called ${name}`);
      return rows[0]?.id;
    });
  }

  async company(name: string) {
    const id = await this.companyOrNull(name);
    if (!id)
      throw new RowError(
        `No company called ${name}: add it, or import companies first`,
      );
    return id;
  }

  /** By email, among those not erased. */
  async contact(email: string) {
    const normalized = normalizeEmail(email);
    const id = await this.once(`contact:${normalized}`, async () => {
      const rows = await this.db
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(inOrg(contacts.orgId), eq(contacts.email, normalized)));
      if (rows.length > 1)
        throw new RowError(`${rows.length} contacts have the email ${email}`);
      return rows[0]?.id;
    });
    if (!id)
      throw new RowError(
        `No contact with the email ${email}: add them, or import contacts first`,
      );
    return id;
  }

  async assetClass(name: string) {
    const id = await this.once(
      `asset_class:${name.toLowerCase()}`,
      async () => {
        const [row] = await this.db
          .select({ id: assetClasses.id })
          .from(assetClasses)
          .where(
            and(
              inOrg(assetClasses.orgId),
              eq(assetClasses.active, true),
              sql`lower(${assetClasses.name}) = lower(${name})`,
            ),
          );
        return row?.id;
      },
    );
    if (!id) throw new RowError(`No asset class called ${name}`);
    return id;
  }

  async group(name: string) {
    const id = await this.groupOrNull(name);
    if (!id) throw new RowError(`No group called ${name}`);
    return id;
  }

  categoryOrNull(name: string) {
    return this.once(`category:${name.toLowerCase()}`, async () => {
      const [row] = await this.db
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(
            inOrg(categories.orgId),
            sql`lower(${categories.name}) = lower(${name})`,
          ),
        );
      return row?.id;
    });
  }

  async category(name: string) {
    const id = await this.categoryOrNull(name);
    if (!id) throw new RowError(`No category called ${name}`);
    return id;
  }

  async catalogItem(name: string) {
    const id = await this.once(`catalog:${name.toLowerCase()}`, async () => {
      const [row] = await this.db
        .select({ id: catalogItems.id })
        .from(catalogItems)
        .where(
          and(
            inOrg(catalogItems.orgId),
            eq(catalogItems.active, true),
            sql`lower(${catalogItems.name}) = lower(${name})`,
          ),
        );
      return row?.id;
    });
    if (!id) throw new RowError(`No catalog item called ${name}`);
    return id;
  }
}
