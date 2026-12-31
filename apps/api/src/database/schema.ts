// ITSM data model (ITSM-2). drizzle-kit generates the migrations from this file.
// Authentication state for @nestjs/authentication lives in ./auth-schema.ts.
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { PLANS, type LimitOverrides } from '../rate-limits/plans.js';
import { sql, type SQL } from 'drizzle-orm';

export * from './auth-schema.js';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => at('created_at').notNull().defaultNow();
const updatedAt = () =>
  at('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// ---------------------------------------------------------------- enums

/**
 * list_editor chooses the columns everyone sees on each list; sales works deals, and no tickets (isStaff).
 * viewer to people_admin each open part of the desk, without its tickets to work (users/user.ts, usesDesk);
 * sales_manager is sales with everyone's deals, and the stages.
 * customer is someone from outside with a contact here: never together with another role, given only
 * from the contact's page, and with access fixed in code (access/customer-access.ts), not by rules.
 * hr works employee records: given only by someone who has it already (hr/hr-people.service.ts), never
 * by an admin, and with access fixed in code too (hr/hr-access.service.ts).
 */
export const ROLES = ['requester', 'agent', 'approver', 'manager', 'admin', 'list_editor', 'sales', 'customer', 'hr', 'viewer', 'problem_manager', 'change_manager', 'asset_manager', 'knowledge_editor', 'desk_setup', 'people_admin', 'sales_manager'] as const;
export type Role = (typeof ROLES)[number];
/** The roles an admin gives people here, and that access rules name. */
export const INSIDE_ROLES = [
  'requester',
  'agent',
  'approver',
  'manager',
  'admin',
  'list_editor',
  'sales',
  'sales_manager',
  'viewer',
  'problem_manager',
  'change_manager',
  'asset_manager',
  'knowledge_editor',
  'desk_setup',
  'people_admin',
] as const satisfies readonly Role[];
export const roleEnum = pgEnum('role', ROLES);

/** What a person shows the desk: whether to route work to them now. */
export const AVAILABILITY = ['available', 'busy', 'away', 'offline'] as const;
export type Availability = (typeof AVAILABILITY)[number];
export const availabilityEnum = pgEnum('availability', AVAILABILITY);

/** The tables an admin grants per role, and how far: none, read, or read and write. */
export const ACCESS_TABLES = ['incidents', 'requests', 'subtasks', 'problems', 'changes', 'assets', 'companies', 'contacts', 'deals', 'quotes', 'invoices', 'users', 'groups', 'categories', 'catalog', 'knowledge', 'reports', 'slas', 'services', 'status_notices'] as const;
export type AccessTable = (typeof ACCESS_TABLES)[number];
/** The CRM's tables: nobody has access to them until the workspace turns the CRM on (organisations.crm_enabled). */
export const CRM_TABLES: readonly AccessTable[] = ['companies', 'contacts', 'deals', 'quotes', 'invoices'];
/** Nothing in FlowDesk is deleted: people are deactivated and articles archived, which are writes. */
export const ACL_OPERATIONS = ['read', 'create', 'write'] as const;
export type AclOperation = (typeof ACL_OPERATIONS)[number];
export const aclOperationEnum = pgEnum('acl_operation', ACL_OPERATIONS);
/** Which tickets, or (owned_by_me) which deals, a rule covers. Other tables only use 'all'. */
export const ACL_CONDITIONS = ['all', 'requested_by_me', 'my_groups', 'assigned_to_me', 'awaiting_my_approval', 'owned_by_me'] as const;
export type AclCondition = (typeof ACL_CONDITIONS)[number];
export const aclConditionEnum = pgEnum('acl_condition', ACL_CONDITIONS);

/** Who may see an article, a catalog item, a service or a notice: the workspace's own people, or customers who sign in as well. */
export const VISIBILITIES = ['internal', 'customers'] as const;
export type Visibility = (typeof VISIBILITIES)[number];
export const visibilityEnum = pgEnum('visibility', VISIBILITIES);
/** Internal unless someone says otherwise, so nothing reaches customers by accident. */
const visibility = () => visibilityEnum('visibility').notNull().default('internal');

export const TICKET_TYPES = ['incident', 'service_request'] as const;
export type TicketType = (typeof TICKET_TYPES)[number];
export const ticketTypeEnum = pgEnum('ticket_type', TICKET_TYPES);

export const TICKET_STATUSES = [
  'new',
  'pending_approval',
  'assigned',
  'in_progress',
  'on_hold',
  'resolved',
  'closed',
  'rejected',
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const ticketStatusEnum = pgEnum('ticket_status', TICKET_STATUSES);

export const PRIORITIES = ['P1', 'P2', 'P3', 'P4'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const priorityEnum = pgEnum('priority', PRIORITIES);

/** `skipped`: a later step that never ran because an earlier approver rejected. */
export const APPROVAL_STATES = ['pending', 'approved', 'rejected', 'skipped'] as const;
export const approvalStateEnum = pgEnum('approval_state', APPROVAL_STATES);
export const slaKindEnum = pgEnum('sla_kind', ['response', 'resolution']);
export const KB_STATUSES = ['draft', 'published', 'archived'] as const;
/** A subtask's life: worked by its group, then complete, or cancelled when it's no longer needed. */
export const SUBTASK_STATUSES = ['open', 'in_progress', 'on_hold', 'complete', 'cancelled'] as const;
export type SubtaskStatus = (typeof SUBTASK_STATUSES)[number];
export const subtaskStatusEnum = pgEnum('subtask_status', SUBTASK_STATUSES);
/** A problem's life: the cause behind one or more incidents, worked until it's fixed for good. */
export const PROBLEM_STATUSES = ['new', 'investigating', 'known_error', 'resolved', 'closed'] as const;
export type ProblemStatus = (typeof PROBLEM_STATUSES)[number];
export const problemStatusEnum = pgEnum('problem_status', PROBLEM_STATUSES);
/** A change's path: standard changes follow an approved template, the rest need a board's approval. */
export const CHANGE_TYPES = ['standard', 'normal', 'emergency'] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];
export const changeTypeEnum = pgEnum('change_type', CHANGE_TYPES);
export const CHANGE_STATUSES = ['new', 'assess', 'authorize', 'scheduled', 'implement', 'review', 'closed', 'cancelled'] as const;
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];
export const changeStatusEnum = pgEnum('change_status', CHANGE_STATUSES);
export const CHANGE_LEVELS = ['low', 'medium', 'high'] as const;
export const changeLevelEnum = pgEnum('change_level', CHANGE_LEVELS);
export const CHANGE_OUTCOMES = ['successful', 'with_issues', 'backed_out'] as const;
export const changeOutcomeEnum = pgEnum('change_outcome', CHANGE_OUTCOMES);
export const ASSET_STATUSES = ['in_use', 'in_stock', 'retired'] as const;
export const assetStatusEnum = pgEnum('asset_status', ASSET_STATUSES);
/** How one asset relates to another, read from the first: "web-1 runs on rack-3". */
export const ASSET_RELATIONS = ['depends_on', 'runs_on', 'connects_to'] as const;
export type AssetRelation = (typeof ASSET_RELATIONS)[number];
export const assetRelationEnum = pgEnum('asset_relation', ASSET_RELATIONS);
/** Where a company stands with the workspace: not yet a customer, one now, or one before. */
export const COMPANY_STATUSES = ['prospect', 'customer', 'former'] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];
export const companyStatusEnum = pgEnum('company_status', COMPANY_STATUSES);
/** What a pipeline stage means for the deals in it: still being worked, or how they ended. */
export const DEAL_STAGE_KINDS = ['open', 'won', 'lost'] as const;
export type DealStageKind = (typeof DEAL_STAGE_KINDS)[number];
export const dealStageKindEnum = pgEnum('deal_stage_kind', DEAL_STAGE_KINDS);
/** What someone did with a customer, or plans to. */
export const ACTIVITY_KINDS = ['call', 'meeting', 'email', 'note', 'task'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export const activityKindEnum = pgEnum('activity_kind', ACTIVITY_KINDS);
/** What a customer can ask for in the CRM portal. */
export const CUSTOMER_ASKS = ['question', 'sales', 'meeting', 'correction'] as const;
export type CustomerAsk = (typeof CUSTOMER_ASKS)[number];
export const customerAskEnum = pgEnum('customer_ask', CUSTOMER_ASKS);
/** The kinds of column an admin can add to a table. */
export const CUSTOM_FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'checkbox', 'choice'] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];
export const kbStatusEnum = pgEnum('kb_status', KB_STATUSES);

// ---------------------------------------------------------------- organisations

/** Who runs a workspace: a company with a team, or one person running their own desk. */
export const ORG_KINDS = ['company', 'individual'] as const;
export type OrgKind = (typeof ORG_KINDS)[number];
export const orgKindEnum = pgEnum('org_kind', ORG_KINDS);
/** The workspace's usage plan: sets its rate limits (src/rate-limits/plans.ts). */
export const orgPlanEnum = pgEnum('org_plan', PLANS);

/**
 * A workspace. Everything people make in FlowDesk belongs to one, and nobody sees another's:
 * every query filters by the signed-in person's organisation (tenancy/tenant.ts).
 */
export interface VirtualAgentSettings {
  enabled: boolean
  name: string
  /** Its first message; empty uses the built-in one. */
  greeting: string
  /** The AI agent that answers free text; null keeps it guided (help articles, tickets, forms). */
  agentId: string | null
}

/** privileged: admins, managers, HR and people admins. everyone: everyone but customers. */
export const TWO_STEP_RULES = ['optional', 'privileged', 'everyone'] as const;
export type TwoStepRule = (typeof TWO_STEP_RULES)[number];

export const organisations = pgTable('organisations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  kind: orgKindEnum('kind').notNull().default('company'),
  /** The last numbers used, per kind of record: each workspace counts from 1001. */
  ticketCounter: integer('ticket_counter').notNull().default(1000),
  subtaskCounter: integer('subtask_counter').notNull().default(1000),
  problemCounter: integer('problem_counter').notNull().default(1000),
  changeCounter: integer('change_counter').notNull().default(1000),
  assetCounter: integer('asset_counter').notNull().default(1000),
  companyCounter: integer('company_counter').notNull().default(1000),
  dealCounter: integer('deal_counter').notNull().default(1000),
  quoteCounter: integer('quote_counter').notNull().default(1000),
  employeeCounter: integer('employee_counter').notNull().default(1000),
  /** The workspace's own logo, on the attachments disk; null shows FlowDesk's. */
  logoKey: text('logo_key'),
  /** The name shown beside the logo in the header; null uses the workspace name. */
  brandName: text('brand_name'),
  /** Show FlowDesk next to the workspace's brand ("FlowDesk × Acme"), or the workspace's alone. */
  showFlowdesk: boolean('show_flowdesk').notNull().default(true),
  /** The portal's AgentDesk helper: guided help without AI, an AI agent's answers with one. */
  virtualAgent: jsonb('virtual_agent').$type<VirtualAgentSettings>().notNull().default({ enabled: true, name: 'AgentDesk', greeting: '', agentId: null }),
  /** Its usage plan, which sets its rate limits; a subscription changes this. */
  plan: orgPlanEnum('plan').notNull().default('standard'),
  /** Single limits for this workspace over its plan's (a custom deal), e.g. { "aiMessagesPerDay": 5000 }. */
  rateLimits: jsonb('rate_limits').$type<LimitOverrides>().notNull().default({}),
  /** A ticket can't be resolved until someone has logged time on it or on one of its subtasks. */
  requireTime: boolean('require_time').notNull().default(false),
  /** Companies and contacts. Off, nobody has access to them, whatever the rules say; the records stay. */
  crmEnabled: boolean('crm_enabled').notNull().default(false),
  /** Employee records. Off, nobody can open them, HR people included; the records stay. */
  hrEnabled: boolean('hr_enabled').notNull().default(false),
  /** Who can't work here without a second step at sign-in. Anyone may turn it on for themselves. */
  twoStep: text('two_step').$type<TwoStepRule>().notNull().default('optional'),
  /** Who quotes and invoices are from, and what they start with. */
  billing: jsonb('billing').$type<Partial<BillingSettings>>().notNull().default({}),
  /** What every deal's value is in (ISO 4217). Changing it relabels amounts; nothing is converted. */
  currency: text('currency').notNull().default('INR'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Workspaces asked for on the sign-up page, until the link in the email is used: nothing is made before that. */
export const signUps = pgTable(
  'sign_ups',
  {
    /** SHA-256 of the link's token. */
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    details: jsonb('details').$type<SignUpDetails>().notNull(),
    expiresAt: at('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sign_ups_email_idx').on(t.email)],
);
export interface SignUpDetails {
  organisation: { name: string; kind: 'company' | 'individual' };
  timeZone: string;
  adminName: string;
}

/** The workspace a row belongs to. */
const orgId = () =>
  uuid('org_id')
    .notNull()
    .references(() => organisations.id, { onDelete: 'cascade' });

// ---------------------------------------------------------------- people

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** One account per email address, across every workspace: signing in finds the workspace. */
  orgId: orgId(),
  email: text('email').notNull().unique(), // stored normalized (trim, NFC, lower case)
  name: text('name').notNull(),
  /** Null for accounts that only sign in through SSO. */
  passwordHash: text('password_hash'),
  emailVerified: boolean('email_verified').notNull().default(false),
  roles: roleEnum('roles').array().notNull().default(['requester']),
  active: boolean('active').notNull().default(true),
  /** Set when an admin chose the password (new account, reset, import): the user picks their own at next sign-in. */
  passwordChangeRequired: boolean('password_change_required').notNull().default(false),
  availability: availabilityEnum('availability').notNull().default('available'),
  /** Values of the columns admins added to this table (table_fields), by key. */
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index().on(t.orgId), check('users_customer_alone', sql`not ('customer' = any(${t.roles}::text[])) or cardinality(${t.roles}) = 1`)]);

/**
 * Links a user to an external identity provider (OIDC: Entra ID, Google, Okta...).
 * Empty in v1; SSO sign-in adds rows here without changing `users`.
 */
export const userIdentities = pgTable(
  'user_identities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(), // e.g. 'entra', 'google'
    subject: text('subject').notNull(), // the provider's stable user id (`sub`)
    email: text('email'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('user_identities_provider_subject_uq').on(t.provider, t.subject), index().on(t.userId)],
);

export const groups = pgTable('groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: orgId(),
  name: text('name').notNull(),
  description: text('description'),
  email: text('email'),
  managerId: uuid('manager_id').references(() => users.id, { onDelete: 'set null' }),
  /** Told of new tickets that no routing rule sends anywhere. One group per workspace. */
  triage: boolean('triage').notNull().default(false),
  /** Values of the columns admins added to this table (table_fields), by key. */
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('groups_org_name_uq').on(t.orgId, t.name), uniqueIndex('groups_org_triage_uq').on(t.orgId).where(sql`${t.triage}`)]);

export const groupMembers = pgTable(
  'group_members',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] }), index().on(t.userId)],
);

// ---------------------------------------------------------------- configuration

export const categories = pgTable('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: orgId(),
  name: text('name').notNull(),
  description: text('description'),
  /** Auto-routing target for New -> Assigned. */
  defaultGroupId: uuid('default_group_id').references(() => groups.id, { onDelete: 'set null' }),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  /** Values of the columns admins added to this table (table_fields), by key. */
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
}, (t) => [uniqueIndex('categories_org_name_uq').on(t.orgId, t.name)]);

export interface WorkingHours {
  /** 0 = Sunday ... 6 = Saturday. */
  day: number;
  /** 'HH:mm' in the calendar's time zone. */
  start: string;
  end: string;
}

export const businessCalendars = pgTable('business_calendars', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: orgId(),
  name: text('name').notNull(),
  timeZone: text('time_zone').notNull(), // IANA, e.g. 'Asia/Kolkata'
  workingHours: jsonb('working_hours').$type<WorkingHours[]>().notNull(),
}, (t) => [uniqueIndex('business_calendars_org_name_uq').on(t.orgId, t.name)]);

export const holidays = pgTable(
  'holidays',
  {
    calendarId: uuid('calendar_id')
      .notNull()
      .references(() => businessCalendars.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    name: text('name').notNull(),
  },
  (t) => [primaryKey({ columns: [t.calendarId, t.date] })],
);

export const slaPolicies = pgTable(
  'sla_policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull().default(''),
    description: text('description').notNull().default(''),
    priority: priorityEnum('priority').notNull(),
    /** Null applies to both ticket types. */
    ticketType: ticketTypeEnum('ticket_type'),
    responseMinutes: integer('response_minutes').notNull(),
    resolutionMinutes: integer('resolution_minutes').notNull(),
    /** Null means 24x7 wall-clock time. */
    calendarId: uuid('calendar_id').references(() => businessCalendars.id),
    /** Percentage of the target at which to warn (escalate). */
    warnAtPercent: integer('warn_at_percent').notNull().default(80),
    active: boolean('active').notNull().default(true),
    /** The customers it's for; empty means every ticket no such definition covers. Companies are never deleted, so no id here goes stale. */
    companyIds: uuid('company_ids').array().notNull().default([]),
    /** Values of the columns admins added to this table (table_fields), by key. */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  // One active definition per priority and ticket type; old ones stay for the tickets that used them.
  // Those for chosen companies may not share a company either: sla/overlap.ts checks that.
  (t) => [uniqueIndex('sla_policies_priority_type_uq').on(t.orgId, t.priority, t.ticketType).where(sql`${t.active} and ${t.companyIds} = '{}'`)],
);

export interface CatalogField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select' | 'date' | 'checkbox';
  required?: boolean;
  options?: string[];
}

export const catalogItems = pgTable('catalog_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: orgId(),
  name: text('name').notNull(),
  description: text('description'),
  categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
  fulfilmentGroupId: uuid('fulfilment_group_id').references(() => groups.id, { onDelete: 'set null' }),
  defaultPriority: priorityEnum('default_priority').notNull().default('P3'),
  /** Approvers are listed in catalog_item_approvers; with none, requests are approved automatically. */
  requiresApproval: boolean('requires_approval').notNull().default(false),
  formFields: jsonb('form_fields').$type<CatalogField[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  visibility: visibility(),
  /** Values of the columns admins added to this table (table_fields), by key. */
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),

  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('catalog_items_org_name_uq').on(t.orgId, t.name)]);

/** An item's approval chain, in order: step 1 decides first. */
export const catalogItemApprovers = pgTable(
  'catalog_item_approvers',
  {
    catalogItemId: uuid('catalog_item_id')
      .notNull()
      .references(() => catalogItems.id, { onDelete: 'cascade' }),
    step: integer('step').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.catalogItemId, t.step] })],
);

// ---------------------------------------------------------------- tickets

export const tickets = pgTable(
  'tickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** INC0001001, REQ0001002: counted per workspace (organisations.ticket_counter). */
    number: text('number').notNull(),
    type: ticketTypeEnum('type').notNull(),
    status: ticketStatusEnum('status').notNull().default('new'),
    priority: priorityEnum('priority').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    requesterId: uuid('requester_id')
      .notNull()
      .references(() => users.id),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    categoryId: uuid('category_id').references(() => categories.id),
    catalogItemId: uuid('catalog_item_id').references(() => catalogItems.id),
    formData: jsonb('form_data').$type<Record<string, unknown>>(),
    assignedGroupId: uuid('assigned_group_id').references(() => groups.id),
    assigneeId: uuid('assignee_id').references(() => users.id),
    /** The problem behind this incident, if one is known: many incidents, one problem. */
    problemId: uuid('problem_id').references((): AnyPgColumn => problems.id, { onDelete: 'set null' }),
    /** The customer it's for, and who there asked. Both empty on the workspace's own tickets. */
    companyId: uuid('company_id').references((): AnyPgColumn => companies.id),
    contactId: uuid('contact_id').references((): AnyPgColumn => contacts.id),
    onHoldReason: text('on_hold_reason'),
    resolutionNote: text('resolution_note'),
    rejectionReason: text('rejection_reason'),
    firstRespondedAt: at('first_responded_at'),
    resolvedAt: at('resolved_at'),
    closedAt: at('closed_at'),
    /** Values of the columns admins added to this table (table_fields), by key. */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('tickets_org_number_uq').on(t.orgId, t.number),
    index().on(t.orgId, t.status),
    index().on(t.requesterId),
    index().on(t.assignedGroupId, t.status),
    index().on(t.assigneeId, t.status),
    index().on(t.problemId),
    index().on(t.companyId, t.createdAt),
    index().on(t.contactId),
    index().on(t.createdAt),
  ],
);

/**
 * The cause behind one or more incidents. Known error means the cause is understood and there is a
 * workaround, kept as a knowledge article too; incidents point at their problem (tickets.problem_id).
 */
export const problems = pgTable(
  'problems',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** PRB0001001: counted per workspace (organisations.problem_counter). */
    number: text('number').notNull(),
    status: problemStatusEnum('status').notNull().default('new'),
    priority: priorityEnum('priority').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    rootCause: text('root_cause').notNull().default(''),
    workaround: text('workaround').notNull().default(''),
    assignedGroupId: uuid('assigned_group_id').references(() => groups.id),
    assigneeId: uuid('assignee_id').references(() => users.id),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    /** The article its workaround was published as. */
    articleId: uuid('article_id').references((): AnyPgColumn => kbArticles.id, { onDelete: 'set null' }),
    resolutionNote: text('resolution_note'),
    resolvedAt: at('resolved_at'),
    closedAt: at('closed_at'),
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('problems_org_number_uq').on(t.orgId, t.number), index().on(t.orgId, t.status), index().on(t.assignedGroupId, t.status), index().on(t.createdAt)],
);

// ---------------------------------------------------------------- changes

/** Ready-made standard changes. Only an approved one lets its changes skip the board. */
export const changeTemplates = pgTable(
  'change_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    risk: changeLevelEnum('risk').notNull().default('low'),
    impact: changeLevelEnum('impact').notNull().default('low'),
    services: text('services').array().notNull().default([]),
    implementationPlan: text('implementation_plan').notNull().default(''),
    backoutPlan: text('backout_plan').notNull().default(''),
    testPlan: text('test_plan').notNull().default(''),
    assignedGroupId: uuid('assigned_group_id').references(() => groups.id),
    approved: boolean('approved').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('change_templates_org_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

/** Planned work on a live service: who does what and when, and how to undo it. */
export const changes = pgTable(
  'changes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** CHG0001001: counted per workspace (organisations.change_counter). */
    number: text('number').notNull(),
    type: changeTypeEnum('type').notNull(),
    status: changeStatusEnum('status').notNull().default('new'),
    risk: changeLevelEnum('risk').notNull().default('low'),
    impact: changeLevelEnum('impact').notNull().default('low'),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    implementationPlan: text('implementation_plan').notNull().default(''),
    backoutPlan: text('backout_plan').notNull().default(''),
    testPlan: text('test_plan').notNull().default(''),
    /** The services it touches, by name; two changes sharing one in the same window conflict. */
    services: text('services').array().notNull().default([]),
    plannedStart: at('planned_start'),
    plannedEnd: at('planned_end'),
    /** Why it goes ahead inside a blackout window. */
    overrideReason: text('override_reason'),
    /** The template a standard change was made from. */
    templateId: uuid('template_id').references(() => changeTemplates.id, { onDelete: 'set null' }),
    assignedGroupId: uuid('assigned_group_id').references(() => groups.id),
    assigneeId: uuid('assignee_id').references(() => users.id),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    outcome: changeOutcomeEnum('outcome'),
    /** What the review found, or why it was cancelled. */
    closeNote: text('close_note'),
    startedAt: at('started_at'),
    finishedAt: at('finished_at'),
    closedAt: at('closed_at'),
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('changes_org_number_uq').on(t.orgId, t.number),
    index().on(t.orgId, t.status),
    index().on(t.orgId, t.plannedStart),
    index().on(t.assignedGroupId, t.status),
  ],
);

/** Incidents and requests a change fixes, or that it caused. */
export const changeTickets = pgTable(
  'change_tickets',
  {
    changeId: uuid('change_id')
      .notNull()
      .references(() => changes.id, { onDelete: 'cascade' }),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.changeId, t.ticketId] }), index().on(t.ticketId)],
);
export const changeProblems = pgTable(
  'change_problems',
  {
    changeId: uuid('change_id')
      .notNull()
      .references(() => changes.id, { onDelete: 'cascade' }),
    problemId: uuid('problem_id')
      .notNull()
      .references(() => problems.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.changeId, t.problemId] }), index().on(t.problemId)],
);

// ---------------------------------------------------------------- assets

/** Kinds of asset (laptop, server…), each with fields of its own. */
export const assetClasses = pgTable(
  'asset_classes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    /** What an asset of this class also records, like a catalog item's questions. */
    fields: jsonb('fields').$type<CatalogField[]>().notNull().default([]),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('asset_classes_org_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

/** A configuration item: a device, server, application or service the desk looks after. */
export const assets = pgTable(
  'assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** The label on it; AST0001001 and on when none is given (organisations.asset_counter). */
    tag: text('tag').notNull(),
    name: text('name').notNull(),
    classId: uuid('class_id')
      .notNull()
      .references(() => assetClasses.id),
    status: assetStatusEnum('status').notNull().default('in_use'),
    serial: text('serial').notNull().default(''),
    location: text('location').notNull().default(''),
    description: text('description').notNull().default(''),
    /** Who has it. */
    ownerId: uuid('owner_id').references(() => users.id),
    /** Who looks after it. */
    supportGroupId: uuid('support_group_id').references(() => groups.id),
    /** The customer it belongs to or is there for; empty for the workspace's own. */
    companyId: uuid('company_id').references((): AnyPgColumn => companies.id),
    /** Values of its class's fields, by key. */
    attributes: jsonb('attributes').$type<Record<string, unknown>>().notNull().default({}),
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('assets_org_tag_uq').on(t.orgId, sql`lower(${t.tag})`), index().on(t.orgId, t.status), index().on(t.classId), index().on(t.ownerId), index().on(t.supportGroupId), index().on(t.companyId)],
);

export const assetRelations = pgTable(
  'asset_relations',
  {
    fromId: uuid('from_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    toId: uuid('to_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    type: assetRelationEnum('type').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.fromId, t.toId, t.type] }), index().on(t.toId), check('asset_relations_not_self', sql`${t.fromId} <> ${t.toId}`)],
);

/** The assets a ticket, change or problem is about: exactly one of the three is set. */
export const assetLinks = pgTable(
  'asset_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    ticketId: uuid('ticket_id').references(() => tickets.id, { onDelete: 'cascade' }),
    changeId: uuid('change_id').references(() => changes.id, { onDelete: 'cascade' }),
    problemId: uuid('problem_id').references(() => problems.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('asset_links_ticket_uq').on(t.ticketId, t.assetId),
    uniqueIndex('asset_links_change_uq').on(t.changeId, t.assetId),
    uniqueIndex('asset_links_problem_uq').on(t.problemId, t.assetId),
    index().on(t.assetId),
    check('asset_links_one_record', sql`num_nonnulls(${t.ticketId}, ${t.changeId}, ${t.problemId}) = 1`),
  ],
);

/** A company the workspace deals with: a customer it supports, or one it hopes to. */
export const companies = pgTable(
  'companies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** ACC0001001: counted per workspace (organisations.company_counter). */
    number: text('number').notNull(),
    name: text('name').notNull(),
    status: companyStatusEnum('status').notNull().default('prospect'),
    website: text('website').notNull().default(''),
    /** The domains its people email from, lower case and without "@"; never a public one like gmail.com. */
    domains: text('domains').array().notNull().default([]),
    industry: text('industry').notNull().default(''),
    address: text('address').notNull().default(''),
    description: text('description').notNull().default(''),
    /** Who looks after it. */
    ownerId: uuid('owner_id').references(() => users.id),
    /** The company it's part of. Checked at the end of a transaction (0029_crm), so a clone can load both in any order. */
    parentId: uuid('parent_id').references((): AnyPgColumn => companies.id),
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('companies_org_number_uq').on(t.orgId, t.number), index().on(t.orgId, t.status), index().on(t.ownerId), index().on(t.parentId)],
);

/** Someone at a company. Not an account: a contact can't sign in, though one may be linked to an account. */
export const contacts = pgTable(
  'contacts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    /** Stored normalized, like an account's. Two contacts may share one: forms and imports warn. */
    email: text('email'),
    phone: text('phone').notNull().default(''),
    jobTitle: text('job_title').notNull().default(''),
    companyId: uuid('company_id').references(() => companies.id),
    /** Their account here, if they have one. */
    userId: uuid('user_id').references(() => users.id),
    /** They asked not to be emailed, or called. */
    noEmail: boolean('no_email').notNull().default(false),
    noPhone: boolean('no_phone').notNull().default(false),
    /** False once they've left. */
    active: boolean('active').notNull().default(true),
    /** Signed in, they see every ticket raised by someone at their company, not only their own. */
    seesCompanyTickets: boolean('sees_company_tickets').notNull().default(false),
    notes: text('notes').notNull().default(''),
    /** When an admin erased their personal data; the row stays so what points at it still does. */
    erasedAt: at('erased_at'),
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.orgId, t.email), index().on(t.companyId), uniqueIndex('contacts_user_uq').on(t.userId)],
);

/** The steps a deal goes through, in order. Admins set them up; at least one of each kind stays. */
export const dealStages = pgTable(
  'deal_stages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    /** The chance of winning a deal here, in percent: 100 once won, 0 once lost. */
    probability: integer('probability').notNull(),
    kind: dealStageKindEnum('kind').notNull().default('open'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.orgId, t.position)],
);

/** Something the workspace hopes to sell to a company. A lead is a deal in the first stage. */
export const deals = pgTable(
  'deals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** OPP0001001: counted per workspace (organisations.deal_counter). */
    number: text('number').notNull(),
    title: text('title').notNull(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    contactId: uuid('contact_id').references(() => contacts.id),
    stageId: uuid('stage_id')
      .notNull()
      .references(() => dealStages.id),
    /** An exact amount in the workspace's currency (organisations.currency); null until someone knows. */
    value: numeric('value', { precision: 14, scale: 2 }),
    expectedClose: date('expected_close', { mode: 'string' }),
    /** Whose deal it is: sales people see only their own (acl_rules, owned_by_me). */
    ownerId: uuid('owner_id').references(() => users.id),
    lostReason: text('lost_reason').notNull().default(''),
    description: text('description').notNull().default(''),
    /** When it was won or lost; null while it's open. */
    closedAt: at('closed_at'),
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('deals_org_number_uq').on(t.orgId, t.number), index().on(t.stageId), index().on(t.companyId), index().on(t.contactId), index().on(t.ownerId)],
);

export const SALES_DOCUMENT_KINDS = ['quote', 'invoice'] as const;
export type SalesDocumentKind = (typeof SALES_DOCUMENT_KINDS)[number];
/** A quote is drafted, sent, then accepted or declined. An invoice is drafted, issued, then paid. Either can be cancelled. */
export const SALES_DOCUMENT_STATUSES = ['draft', 'sent', 'accepted', 'declined', 'issued', 'paid', 'cancelled'] as const;
export type SalesDocumentStatus = (typeof SALES_DOCUMENT_STATUSES)[number];
export const PAYMENT_METHODS = ['bank', 'upi', 'card', 'cheque', 'cash', 'tds', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Who a workspace's quotes and invoices are from. */
export interface SellerDetails {
  name: string;
  address: string;
  /** Empty: it isn't registered for GST, and its invoices show plain tax. */
  gstin: string;
  email: string;
  phone: string;
  /** Account number, IFSC, UPI: how to pay. */
  bank: string;
}
export interface BillingSettings extends SellerDetails {
  quoteTerms: string;
  invoiceTerms: string;
  /** Days a quote stays open, and days a customer has to pay. */
  validDays: number;
  dueDays: number;
  /** What invoice numbers start with: INV gives INV-2627-00001. */
  prefix: string;
}
/** Who a quote or invoice is to, as written on it. It stays when the company's record changes. */
export interface CustomerDetails {
  name: string;
  address: string;
  gstin: string;
  /** The GST code of the state of supply, such as 29. Empty until it's chosen. */
  state: string;
  attention: string;
  email: string;
}
/** Amounts are exact text, as numeric columns are. */
export interface SalesLine {
  description: string;
  /** HSN for goods, SAC for services. */
  code: string;
  quantity: string;
  unit: string;
  price: string;
  /** Percent. */
  discount: string;
  taxRate: string;
}

/** Quotes and invoices. Once issued, an invoice only changes in what's been paid, or is cancelled. */
export const salesDocuments = pgTable(
  'sales_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    kind: text('kind').$type<SalesDocumentKind>().notNull(),
    /** A quote's from the start (QUO0001001); an invoice's when it's issued, so none are missing (invoice_series). */
    number: text('number'),
    title: text('title').notNull(),
    status: text('status').$type<SalesDocumentStatus>().notNull().default('draft'),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    contactId: uuid('contact_id').references(() => contacts.id),
    dealId: uuid('deal_id').references(() => deals.id),
    /** The quote an invoice was made from. */
    quoteId: uuid('quote_id').references((): AnyPgColumn => salesDocuments.id),
    ownerId: uuid('owner_id').references(() => users.id),
    customer: jsonb('customer').$type<CustomerDetails>().notNull(),
    /** Who it was from when it was issued or sent; null for a draft, which follows the settings. */
    seller: jsonb('seller').$type<SellerDetails>(),
    lines: jsonb('lines').$type<SalesLine[]>().notNull().default([]),
    currency: text('currency').notNull(),
    subtotal: numeric('subtotal', { precision: 16, scale: 2 }).notNull().default('0'),
    tax: numeric('tax', { precision: 16, scale: 2 }).notNull().default('0'),
    total: numeric('total', { precision: 16, scale: 2 }).notNull().default('0'),
    paid: numeric('paid', { precision: 16, scale: 2 }).notNull().default('0'),
    /** When it was issued, or a quote first sent. */
    issuedOn: date('issued_on', { mode: 'string' }),
    /** A quote is open until this day; an invoice is due by it. */
    dueOn: date('due_on', { mode: 'string' }),
    terms: text('terms').notNull().default(''),
    cancelReason: text('cancel_reason').notNull().default(''),
    emailedAt: at('emailed_at'),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('sales_documents_number_uq').on(t.orgId, t.kind, t.number), index().on(t.orgId, t.kind, t.status), index().on(t.companyId), index().on(t.dealId), index().on(t.quoteId)],
);

/** Money received for an invoice. */
export const salesPayments = pgTable(
  'sales_payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => salesDocuments.id, { onDelete: 'cascade' }),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    paidOn: date('paid_on', { mode: 'string' }).notNull(),
    method: text('method').$type<PaymentMethod>().notNull(),
    reference: text('reference').notNull().default(''),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.documentId)],
);

/** The last invoice number given in each series, such as INV-2627. Kept apart so a number is never given twice or skipped. */
export const invoiceSeries = pgTable(
  'invoice_series',
  {
    orgId: orgId(),
    series: text('series').notNull(),
    last: integer('last').notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.series] })],
);

/**
 * A call, meeting, email, note or task: done, or still to do. It's seen by whoever sees the record
 * it's on, so one on a deal is hidden from those the deal is.
 */
export const activities = pgTable(
  'activities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    kind: activityKindEnum('kind').notNull(),
    title: text('title').notNull(),
    notes: text('notes').notNull().default(''),
    /** Set for one on a deal; its company is then the deal's, and companyId stays empty. */
    dealId: uuid('deal_id').references(() => deals.id, { onDelete: 'cascade' }),
    companyId: uuid('company_id').references(() => companies.id),
    /** Who it was with. */
    contactId: uuid('contact_id').references(() => contacts.id),
    /** Who does it, and is reminded of it. */
    ownerId: uuid('owner_id').references(() => users.id),
    dueDate: date('due_date', { mode: 'string' }),
    /** The day it was done; null while it's still to do. */
    doneOn: date('done_on', { mode: 'string' }),
    /** The customer sees it in the CRM portal: its kind, title, day and `customerNote`, never `notes`. */
    shared: boolean('shared').notNull().default(false),
    /** Written for the customer: where to meet, or the answer to what they asked. */
    customerNote: text('customer_note').notNull().default(''),
    /** Set when the customer added it themselves, in the CRM portal. */
    asked: customerAskEnum('asked'),
    /** When its owner was emailed that it's due; empties when the day or the owner changes. */
    remindedAt: at('reminded_at'),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.dealId),
    index().on(t.companyId),
    index().on(t.contactId),
    index().on(t.ownerId, t.dueDate),
    index('activities_to_remind_idx').on(t.dueDate).where(sql`${t.doneOn} is null and ${t.remindedAt} is null`),
    check('activities_about_something', sql`num_nonnulls(${t.dealId}, ${t.companyId}, ${t.contactId}) >= 1`),
    check('activities_deal_or_company', sql`${t.dealId} is null or ${t.companyId} is null`),
  ],
);

/** Times nothing should change, such as year-end close. A change inside one needs a reason. */
export const blackoutWindows = pgTable(
  'blackout_windows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    reason: text('reason').notNull().default(''),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.orgId, t.endsAt)],
);

/** Who approves changes: a group's members, and how many of them it takes (null: all of them). */
export const changeSettings = pgTable('change_settings', {
  orgId: orgId().primaryKey(),
  boardGroupId: uuid('board_group_id').references(() => groups.id, { onDelete: 'set null' }),
  boardApprovals: integer('board_approvals'),
  emergencyGroupId: uuid('emergency_group_id').references(() => groups.id, { onDelete: 'set null' }),
  emergencyApprovals: integer('emergency_approvals').default(1),
  updatedAt: updatedAt(),
});

/**
 * A piece of an incident or request handed to a group, e.g. "Order the laptop" for Procurement.
 * The parent can't be resolved while any of its subtasks is still open.
 */
export const subtasks = pgTable(
  'subtasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** TASK0001001: counted per workspace (organisations.subtask_counter). */
    number: text('number').notNull(),
    parentId: uuid('parent_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    status: subtaskStatusEnum('status').notNull().default('open'),
    priority: priorityEnum('priority').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    assignedGroupId: uuid('assigned_group_id')
      .notNull()
      .references(() => groups.id),
    assigneeId: uuid('assignee_id').references(() => users.id),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id),
    onHoldReason: text('on_hold_reason'),
    /** What was done (Complete) or why it was dropped (Cancelled). */
    closeNote: text('close_note'),
    closedAt: at('closed_at'),
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('subtasks_org_number_uq').on(t.orgId, t.number), index().on(t.parentId), index().on(t.assignedGroupId, t.status), index().on(t.assigneeId, t.status), index().on(t.createdAt)],
);

export const ticketComments = pgTable(
  'ticket_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id),
    body: text('body').notNull(),
    /** Work notes are visible to agents only. */
    internal: boolean('internal').notNull().default(false),
    /** The duplicate this was copied from when it was merged into this ticket. */
    mergedFromId: uuid('merged_from_id').references(() => tickets.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.ticketId, t.createdAt)],
);

export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    commentId: uuid('comment_id').references(() => ticketComments.id, { onDelete: 'set null' }),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    storageKey: text('storage_key').notNull(),
    uploadedById: uuid('uploaded_by_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.ticketId)],
);

/** One person's decision on a service request or on a change: exactly one of the two is set. */
export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ticketId: uuid('ticket_id').references(() => tickets.id, { onDelete: 'cascade' }),
    changeId: uuid('change_id').references(() => changes.id, { onDelete: 'cascade' }),
    approverId: uuid('approver_id')
      .notNull()
      .references(() => users.id),
    /** Position in a request's chain, copied from the catalog item. A change's board all decide at step 1. */
    step: integer('step').notNull().default(1),
    state: approvalStateEnum('state').notNull().default('pending'),
    comment: text('comment'),
    decidedAt: at('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.ticketId),
    index().on(t.changeId),
    index().on(t.approverId, t.state),
    check('approvals_one_subject', sql`num_nonnulls(${t.ticketId}, ${t.changeId}) = 1`),
  ],
);

/** One response clock and one resolution clock per ticket. */
export const ticketSlas = pgTable(
  'ticket_slas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    kind: slaKindEnum('kind').notNull(),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => slaPolicies.id),
    targetMinutes: integer('target_minutes').notNull(),
    calendarId: uuid('calendar_id').references(() => businessCalendars.id),
    startedAt: at('started_at').notNull(),
    dueAt: at('due_at').notNull(),
    /** When the warning (escalation) is due: warnAtPercent of the target, moved like dueAt. */
    warnAt: at('warn_at'),
    /** Set while paused (On hold, Resolved); resuming pushes dueAt out by the paused time. */
    pausedAt: at('paused_at'),
    stoppedAt: at('stopped_at'),
    warnedAt: at('warned_at'),
    breachedAt: at('breached_at'),
  },
  (t) => [uniqueIndex('ticket_slas_ticket_kind_uq').on(t.ticketId, t.kind), index().on(t.dueAt), index().on(t.warnAt)],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orgId: orgId(),
    entityType: text('entity_type').notNull(), // 'ticket', 'user', 'catalog_item', ...
    entityId: uuid('entity_id').notNull(),
    /** Null for system actions (auto-routing, auto-close, SLA breach). */
    actorId: uuid('actor_id').references(() => users.id),
    action: text('action').notNull(), // 'created', 'status_changed', 'assigned', ...
    changes: jsonb('changes').$type<Record<string, { from: unknown; to: unknown }>>(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.entityType, t.entityId, t.createdAt)],
);

// ---------------------------------------------------------------- knowledge base

export const kbArticles = pgTable(
  'kb_articles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    body: text('body').notNull(),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    status: kbStatusEnum('status').notNull().default('draft'),
    visibility: visibility(),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id),
    publishedAt: at('published_at'),
    /** Values of the columns admins added to this table (table_fields), by key. */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('kb_articles_org_slug_uq').on(t.orgId, t.slug), index().on(t.orgId, t.status), index('kb_articles_search_index').using('gin', kbSearchVector(t.title, t.body))],
);

/**
 * Title words weigh more than body words, and a word with a hyphen is found without it too (Wi-Fi,
 * wifi). The search query must use this same expression to use the index.
 */
export function kbSearchVector(title: AnyPgColumn | SQL, body: AnyPgColumn | SQL) {
  const both = (text: AnyPgColumn | SQL) => sql`to_tsvector('english', ${text} || ' ' || regexp_replace(${text}, '([[:alnum:]])-(?=[[:alnum:]])', '\\1', 'g'))`;
  return sql`(setweight(${both(title)}, 'A') || setweight(${both(body)}, 'B'))`;
}

/**
 * Each notification email, by its key (one per event and recipient): claimed
 * before it's sent, and marked sent once the mail server accepted it, so a job
 * that runs twice doesn't email twice.
 */
export const sentEmails = pgTable('sent_emails', {
  key: text('key').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  claimedAt: at('claimed_at').notNull().defaultNow(),
  sentAt: at('sent_at'),
});

/**
 * A user's own preferences for the web app, such as their dashboards and the widgets they made.
 * One JSON value per name; only the user it belongs to can read or write it.
 */
export const userSettings = pgTable(
  'user_settings',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);

/**
 * How far each role reaches into each table. A missing row means the built-in default
 * (access/access-defaults.ts); a person with several roles gets the widest of them.
 */
/**
 * Access control rules. Someone may read, create or write a table's records when an active rule
 * for that table and operation names one of their roles (or no roles: everyone) and its condition
 * holds for the record. A rule with a field narrows one field: when a field has rules, only
 * the people they let in may read or change it.
 */
export const aclRules = pgTable(
  'acl_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    table: text('table').$type<AccessTable>().notNull(),
    operation: aclOperationEnum('operation').notNull(),
    /** Null for the whole record. */
    field: text('field'),
    /** Empty: everyone who is signed in. */
    roles: roleEnum('roles').array().notNull().default([]),
    condition: aclConditionEnum('condition').notNull().default('all'),
    description: text('description').notNull().default(''),
    active: boolean('active').notNull().default(true),
    /** Built-in rules keep admins in and the ticket forms working: they can't be changed. */
    locked: boolean('locked').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [index().on(t.orgId, t.table, t.operation)],
);

/** The columns a list shows, for everyone. Set by people with the list_editor role. */
export const listLayouts = pgTable(
  'list_layouts',
  {
    orgId: orgId(),
    list: text('list').notNull(),
    columns: text('columns').array().notNull(),
    updatedById: uuid('updated_by_id').references(() => users.id),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.list] })],
);

/** Whose menu a section can be kept to. The menu is the desk's; admins see every section. */
export const MENU_ROLES = [
  'agent',
  'manager',
  'approver',
  'list_editor',
  'hr',
  'viewer',
  'problem_manager',
  'change_manager',
  'asset_manager',
  'knowledge_editor',
  'desk_setup',
  'people_admin',
] as const satisfies readonly Role[];
export type MenuRole = (typeof MENU_ROLES)[number];
export interface MenuTopic {
  label: string;
  /** A FlowDesk page (/kb) or a website. */
  address: string;
}

/** Sections admins add to the modules menu, after FlowDesk's own. */
export const menuSections = pgTable(
  'menu_sections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    position: integer('position').notNull(),
    /** Empty: everyone who has the menu. */
    roles: roleEnum('roles').array().$type<MenuRole[]>().notNull().default([]),
    topics: jsonb('topics').$type<MenuTopic[]>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('menu_sections_org_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

/** The tables a notification rule can watch. HR's aren't among them: its records are closed to the admins who write rules. */
export const RULE_TABLES = ['incidents', 'requests', 'subtasks', 'problems', 'changes', 'assets', 'companies', 'contacts', 'deals'] as const satisfies readonly AccessTable[];
export type RuleTable = (typeof RULE_TABLES)[number];
/** Who a rule tells: people on the record, and people chosen by name, group or role. */
export interface RuleRecipients {
  /** Keys of the table's people in notification-rules/rule-tables.ts: assignee, requester, group… */
  people: string[];
  userIds: string[];
  groupIds: string[];
  roles: Role[];
}
/** What a rule does to a record itself. Null, or empty: it leaves that alone. */
export interface RuleActions {
  groupId: string | null;
  /** Who it's assigned to; for assets, companies and deals, who has or owns it. */
  assigneeId: string | null;
  priority: Priority | null;
  status: string | null;
  /** The reason or resolution the new status asks for. */
  statusNote: string;
  /** Fields admins added, by key. */
  fields: { key: string; value: string | number | boolean }[];
  subtask: { title: string; groupId: string } | null;
  /** A work note on the ticket. */
  note: string;
  /** A REST request sent about the record. Rules saved before there were any don't have it. */
  request?: RuleRequest | null;
}
export interface RuleRequest {
  methodId: string;
  /** What to put in each of the method's {{words}}: text that may use the record's own. */
  values: Record<string, string>;
  /** Adds the answer to the ticket as a work note. */
  note: boolean;
}

/**
 * Tells people when a record starts to meet some conditions. Checked every minute against what's
 * stored, so it sees every change however it was made, and conditions that time alone makes true.
 */
export const notificationRules = pgTable(
  'notification_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    table: text('table').$type<RuleTable>().notNull(),
    /** An encoded query, as lists use (conditions/conditions.ts). Empty: every record, so each new one. */
    conditions: text('conditions').notNull().default(''),
    recipients: jsonb('recipients').$type<RuleRecipients>().notNull(),
    /** Both may hold {{number}} and the like, filled in from the record. */
    subject: text('subject').notNull(),
    message: text('message').notNull().default(''),
    byEmail: boolean('by_email').notNull().default(true),
    inApp: boolean('in_app').notNull().default(true),
    /** Tell them again this often while the record still meets the conditions; null: once. */
    repeatHours: integer('repeat_hours'),
    /** Whether records that meet the conditions when the rule starts are told about, or only later ones. */
    tellExisting: boolean('tell_existing').notNull().default(false),
    actions: jsonb('actions').$type<RuleActions>().notNull().default({ groupId: null, assigneeId: null, priority: null, status: null, statusNote: '', fields: [], subtask: null, note: '' }),
    /** The admin who last saved it: its changes are made as them, so they can do no more than that person. */
    runAsId: uuid('run_as_id').references(() => users.id, { onDelete: 'set null' }),
    active: boolean('active').notNull().default(true),
    /** When it took note of what met the conditions already; null: it hasn't yet, since it was made, changed or switched on. */
    startedAt: at('started_at'),
    lastSentAt: at('last_sent_at'),
    /** Why the last check failed; null when it went well. */
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('notification_rules_org_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

/** The records that meet a rule's conditions now, so each is told about once until it stops meeting them. */
export const notificationMatches = pgTable(
  'notification_matches',
  {
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => notificationRules.id, { onDelete: 'cascade' }),
    recordId: uuid('record_id').notNull(),
    /** Null while there's been nobody to tell: it's assigned to no one yet, say. */
    toldAt: at('told_at'),
    /** When a check last found nobody to tell: those wait behind the ones no check has looked at. */
    triedAt: at('tried_at'),
    /** When the rule changed the record itself; null: not yet, or it only tells. */
    actedAt: at('acted_at'),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.recordId] })],
);

/** What a rule did to a record, or why it couldn't. Kept for 90 days. */
export const ruleRuns = pgTable(
  'rule_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => notificationRules.id, { onDelete: 'cascade' }),
    recordId: uuid('record_id').notNull(),
    /** Its number, never a person's name. */
    record: text('record').notNull(),
    result: text('result').notNull(),
    ok: boolean('ok').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.ruleId, t.createdAt), index().on(t.ruleId, t.recordId), index().on(t.createdAt)],
);

/** What a rule told someone: shown under the bell, emailed, or both. Kept for 90 days. */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ruleId: uuid('rule_id').references(() => notificationRules.id, { onDelete: 'set null' }),
    /** The record it's about; null when it's about several. */
    recordId: uuid('record_id'),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    /** Where it leads in the web app, from /. */
    url: text('url').notNull(),
    byEmail: boolean('by_email').notNull(),
    inApp: boolean('in_app').notNull(),
    readAt: at('read_at'),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId, t.createdAt), index().on(t.ruleId, t.createdAt), index().on(t.recordId), index().on(t.createdAt)],
);

// ---------------------------------------------------------------- webhooks

export const WEBHOOK_EVENTS = ['created', 'updated'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/** An address told when records change. */
export const webhooks = pgTable(
  'webhooks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    url: text('url').notNull(),
    /** Signs each message, so the receiver knows it's from here. Encrypted with SECRETS_KEY. */
    secretEncrypted: text('secret_encrypted').notNull(),
    tables: jsonb('tables').$type<RuleTable[]>().notNull(),
    events: jsonb('events').$type<WebhookEvent[]>().notNull(),
    active: boolean('active').notNull().default(true),
    /** Failures in a row; while there are any, nothing is sent before retryAt. */
    failures: integer('failures').notNull().default(0),
    failingSince: at('failing_since'),
    retryAt: at('retry_at'),
    lastSentAt: at('last_sent_at'),
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('webhooks_org_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

/**
 * One message to one webhook. A trigger on audit_log (migration 0050) adds them with the change
 * itself, so none is missed. What it says isn't kept here: it's written from the history as it's sent.
 */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    /** In the order things happened. */
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orgId: orgId(),
    webhookId: uuid('webhook_id')
      .notNull()
      .references(() => webhooks.id, { onDelete: 'cascade' }),
    auditId: bigint('audit_id', { mode: 'number' })
      .notNull()
      .references(() => auditLog.id, { onDelete: 'cascade' }),
    table: text('table').$type<RuleTable>().notNull(),
    event: text('event').$type<WebhookEvent>().notNull(),
    state: text('state').$type<'waiting' | 'sent' | 'failed'>().notNull().default('waiting'),
    attempts: integer('attempts').notNull().default(0),
    error: text('error'),
    createdAt: createdAt(),
    doneAt: at('done_at'),
  },
  (t) => [index().on(t.webhookId, t.state, t.id), index().on(t.auditId), index().on(t.createdAt)],
);

// ---------------------------------------------------------------- REST requests

export const REST_AUTHS = ['none', 'basic', 'bearer', 'header'] as const;
export type RestAuth = (typeof REST_AUTHS)[number];
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
export const REST_BODIES = ['none', 'json', 'form', 'text'] as const;
export type RestBody = (typeof REST_BODIES)[number];
export interface NameValue {
  name: string;
  value: string;
}

/** Another system's API: where it is and how to sign in to it. Its methods are the calls that can be made. */
export const restRequests = pgTable(
  'rest_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    /** What every method's path is added to. */
    url: text('url').notNull(),
    auth: text('auth').$type<RestAuth>().notNull().default('none'),
    /** The user name, or the header a key goes in. */
    authName: text('auth_name').notNull().default(''),
    /** The password, token or key. Encrypted with SECRETS_KEY, and never sent to the browser. */
    secretEncrypted: text('secret_encrypted'),
    /** Sent with every method. */
    headers: jsonb('headers').$type<NameValue[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('rest_requests_org_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

/** One call to that system. Its path, query, headers and body may hold {{words}} filled in as it's sent. */
export const restMethods = pgTable(
  'rest_methods',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => restRequests.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    method: text('method').$type<HttpMethod>().notNull(),
    path: text('path').notNull().default(''),
    query: jsonb('query').$type<NameValue[]>().notNull().default([]),
    headers: jsonb('headers').$type<NameValue[]>().notNull().default([]),
    bodyType: text('body_type').$type<RestBody>().notNull().default('none'),
    body: text('body').notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('rest_methods_name_uq').on(t.requestId, sql`lower(${t.name})`)],
);

/** Each time one was sent. What went out and came back isn't kept, only how it went. */
export const restCalls = pgTable(
  'rest_calls',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orgId: orgId(),
    methodId: uuid('method_id')
      .notNull()
      .references(() => restMethods.id, { onDelete: 'cascade' }),
    /** Whoever pressed Send, or the admin a rule runs as. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Null when a person sent it. */
    ruleId: uuid('rule_id').references(() => notificationRules.id, { onDelete: 'set null' }),
    /** The number of the record a rule sent it about. */
    record: text('record').notNull().default(''),
    /** The words to fill in: emptied once it's sent. */
    values: jsonb('values').$type<Record<string, string>>().notNull().default({}),
    /** Add the answer to the ticket. */
    note: boolean('note').notNull().default(false),
    state: text('state').$type<'waiting' | 'sending' | 'answered' | 'failed'>().notNull().default('waiting'),
    status: integer('status'),
    ms: integer('ms'),
    error: text('error'),
    createdAt: createdAt(),
    startedAt: at('started_at'),
  },
  (t) => [index().on(t.methodId, t.id), index().on(t.state), index().on(t.createdAt)],
);

// ---------------------------------------------------------------- reports people make

export const REPORT_MEASURES = ['count', 'sum', 'average'] as const;
export const REPORT_PERIODS = ['day', 'week', 'month'] as const;
/** What a report shows. Column names are the export's. */
export interface ReportDefinition {
  table: RuleTable;
  /** An encoded query, as lists use. */
  conditions: string;
  kind: 'list' | 'summary';
  /** Lists: the columns, in order, and what they're sorted by. */
  columns: string[];
  sort: { key: string; dir: 'asc' | 'desc' } | null;
  /** Summaries: one line for each value of this column; for a date, each day, week or month. */
  groupBy: string;
  period: (typeof REPORT_PERIODS)[number];
  measure: (typeof REPORT_MEASURES)[number];
  /** What's added up or averaged. */
  measureOf: string;
}
export const REPORT_EVERY = ['day', 'weekday', 'week', 'month'] as const;
export interface ReportSchedule {
  every: (typeof REPORT_EVERY)[number];
  /** Weekly: 1 is Monday. */
  weekday: number;
  /** Monthly: 1 to 28. */
  day: number;
  hour: number;
  userIds: string[];
}

/** A report someone made. It's run as whoever reads it, so it never shows them more than the lists do. */
export const savedReports = pgTable(
  'saved_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    definition: jsonb('definition').$type<ReportDefinition>().notNull(),
    /** Everyone on the desk can open it. */
    shared: boolean('shared').notNull().default(false),
    schedule: jsonb('schedule').$type<ReportSchedule>(),
    /** When the next email is due. Null: none is. */
    nextRunAt: at('next_run_at'),
    lastSentAt: at('last_sent_at'),
    lastError: text('last_error'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.orgId, t.ownerId), index().on(t.nextRunAt)],
);

/** A field's setting in one state: overrides the field's own mandatory and hidden. */
export interface FieldStateRule {
  mandatory?: boolean;
  hidden?: boolean;
}

/**
 * The fields of each table, as admins shaped them. A row is either a column an admin added
 * (built_in false: its values live in the record's `custom`), or the settings of a built-in
 * field (built_in true). Built-in fields without a row keep their defaults.
 */
export const tableFields = pgTable(
  'table_fields',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    table: text('table').$type<AccessTable>().notNull(),
    /** Built-in: the field's name (e.g. 'category'). Added columns: u_ and a name from the label. */
    key: text('key').notNull(),
    builtIn: boolean('built_in').notNull().default(false),
    /** Added columns only. */
    label: text('label').notNull().default(''),
    type: text('type').$type<CustomFieldType>(),
    options: text('options').array().notNull().default([]),
    help: text('help').notNull().default(''),
    /** Off: the field is gone from forms and lists, and no longer checked; its values are kept. */
    active: boolean('active').notNull().default(true),
    mandatory: boolean('mandatory').notNull().default(false),
    hidden: boolean('hidden').notNull().default(false),
    /** Per state (ticket status, subtask status, article status), what changes. */
    states: jsonb('states').$type<Record<string, FieldStateRule>>().notNull().default({}),
    sortOrder: integer('sort_order').notNull().default(0),
    updatedById: uuid('updated_by_id').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('table_fields_table_key_uq').on(t.orgId, t.table, t.key)],
);

/**
 * Personal access tokens: an AI assistant or script connects to the MCP server as the
 * person who made the token, with their roles and access rules. Only the hash is kept.
 */
export const apiTokens = pgTable(
  'api_tokens',
  {
    /** The key's public id, from ApiKeyProvider.generate(). */
    id: text('id').primaryKey(),
    orgId: orgId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    hash: text('hash').notNull(),
    /** read: look things up only. write: also raise, comment on and move tickets. */
    access: text('access').$type<'read' | 'write'>().notNull().default('read'),
    expiresAt: at('expires_at'),
    lastUsedAt: at('last_used_at'),
    revokedAt: at('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [index('api_tokens_user_idx').on(t.userId)],
);

export const AI_PROVIDERS = ['anthropic', 'openai', 'google'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/**
 * An AI agent an admin added to the workspace: a model from Claude, ChatGPT or Gemini with
 * the workspace's own API key, what it may do, and whether people can chat with it.
 */
export const aiAgents = pgTable('ai_agents', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: orgId(),
  name: text('name').notNull(),
  provider: text('provider').$type<AiProvider>().notNull(),
  model: text('model').notNull(),
  /** AES-256-GCM with SECRETS_KEY; never sent back to the browser. */
  apiKeyEncrypted: text('api_key_encrypted').notNull(),
  /** The key's last four characters, to tell keys apart. */
  apiKeyHint: text('api_key_hint').notNull(),
  /** Added to the agent's system prompt: tone, what to focus on, what to avoid. */
  instructions: text('instructions').notNull().default(''),
  /** The FlowDesk tools it may call, always as the person it is talking to. */
  tools: text('tools').array().notNull().default([]),
  /** Shown as a chat assistant: to everyone (portal and desk) or to staff only. */
  chat: text('chat').$type<'off' | 'everyone' | 'staff'>().notNull().default('everyone'),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: at('updated_at').notNull().defaultNow(),
});

/** Where a topic runs: the portal's AgentDesk, the desk's Agent Panel, or both. */
export const TOPIC_AUDIENCES = ['portal', 'desk', 'both'] as const;
export type TopicAudience = (typeof TOPIC_AUDIENCES)[number];

/**
 * A topic's flow as the designer draws it: nodes on a canvas joined by edges. `sourceHandle`
 * names the way out of a node: next, yes/no for a condition, choice-<n> for a choice question.
 * The shape of each node's data is checked in topics.schemas.ts.
 */
export interface TopicFlow {
  nodes: { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> }[];
  edges: { id: string; source: string; sourceHandle?: string | null; target: string }[];
}

/** A conversation the Virtual Agent and the Agent Panel can hold without AI: asks, branches and records. */
export const topics = pgTable(
  'topics',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    /** Typed text containing one of these starts, or offers, the topic. */
    keywords: text('keywords').array().notNull().default([]),
    audience: text('audience').$type<TopicAudience>().notNull().default('both'),
    flow: jsonb('flow').$type<TopicFlow>().notNull(),
    enabled: boolean('enabled').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [index('topics_org_idx').on(t.orgId)],
);

export interface ImportCounts {
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
}

/** A file imported into a table: who, what, and how each row went. */
export const dataImports = pgTable(
  'data_imports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    table: text('table').notNull(),
    filename: text('filename').notNull().default(''),
    format: text('format').notNull(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => users.id),
    counts: jsonb('counts').$type<ImportCounts>().notNull(),
    /** The records it made, by number, name or slug: the first 500. */
    created: text('created').array().notNull().default([]),
    /** Rows that failed, with why: the first 200. */
    errors: jsonb('errors').$type<{ row: number; message: string }[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index('data_imports_org_created_idx').on(t.orgId, t.createdAt)],
);

/** This FlowDesk instance's identity: one row, made the first time it's needed. Config sets carry it. */
export const instance = pgTable('instance', {
  id: uuid('id').primaryKey().defaultRandom(),
  createdAt: createdAt(),
});

export const CONFIG_SET_STATES = ['in_progress', 'complete', 'ignore', 'retrieved', 'committed', 'backed_out'] as const;
export type ConfigSetState = (typeof CONFIG_SET_STATES)[number];

/** What a commit changed, so it can be backed out: each row as it was before, and its state after. */
export interface CommitLogEntry {
  table: string;
  targetId: string;
  before: Record<string, unknown> | null;
  afterHash: string;
}

/**
 * A config set: setup changes recorded as admins make them (local), or a set brought in from
 * another instance (retrieved) to preview and commit. See docs/design/instance-transfer.md.
 */
export const configSets = pgTable(
  'config_sets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    state: text('state').$type<ConfigSetState>().notNull().default('in_progress'),
    /** Changes made with no set chosen go here. One per workspace. */
    isDefault: boolean('is_default').notNull().default(false),
    /** Retrieved sets: where they came from. */
    sourceInstance: uuid('source_instance'),
    sourceName: text('source_name'),
    signed: boolean('signed').notNull().default(false),
    createdById: uuid('created_by_id').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: at('updated_at').notNull().defaultNow(),
    completedAt: at('completed_at'),
    committedAt: at('committed_at'),
    committedById: uuid('committed_by_id').references(() => users.id),
    commitLog: jsonb('commit_log').$type<CommitLogEntry[]>(),
  },
  (t) => [index('config_sets_org_idx').on(t.orgId, t.state), uniqueIndex('config_sets_default_uq').on(t.orgId).where(sql`${t.isDefault}`)],
);

/**
 * One setup record in a set, at its latest state: a portable snapshot (references by name or
 * email, never by id), so it means the same on another instance.
 */
export const configSetEntries = pgTable(
  'config_set_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    setId: uuid('set_id')
      .notNull()
      .references(() => configSets.id, { onDelete: 'cascade' }),
    table: text('table').notNull(),
    /** The record's id where the set was made (a list layout's list name). */
    rowId: text('row_id').notNull(),
    op: text('op').$type<'upsert' | 'delete'>().notNull(),
    /** What people call it: a group's name, a field's label. */
    name: text('name').notNull(),
    /** Its readable key, for finding it on another instance that has no link to it yet. */
    key: text('key').notNull(),
    data: jsonb('data').$type<Record<string, unknown> | null>(),
    hash: text('hash').notNull(),
    actorName: text('actor_name').notNull().default(''),
    /** Exported sets: why a record outside the set came along, e.g. a group a catalog item routes to. */
    reason: text('reason'),
    /** Retrieved sets: what to do with a conflict, or with an entry that can't be applied. */
    choice: text('choice').$type<'take' | 'skip'>(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('config_set_entries_row_uq').on(t.setId, t.table, t.rowId)],
);

/** The set each person's setup changes go to; none means the workspace's Default set. */
export const configCurrent = pgTable('config_current', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  setId: uuid('set_id')
    .notNull()
    .references(() => configSets.id, { onDelete: 'cascade' }),
});

/** Which record here each record from another instance became, and its state when last committed. */
export const transferLinks = pgTable(
  'transfer_links',
  {
    orgId: orgId(),
    table: text('table').notNull(),
    sourceInstance: uuid('source_instance').notNull(),
    sourceId: text('source_id').notNull(),
    targetId: text('target_id').notNull(),
    lastHash: text('last_hash').notNull(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.table, t.sourceInstance, t.sourceId] })],
);

/**
 * A workspace as it was before a clone refreshed it, so the refresh can be undone for 7 days.
 * The backup itself is a clone file on the attachments disk, encrypted with this instance's key.
 */
export const cloneBackups = pgTable(
  'clone_backups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    storageKey: text('storage_key').notNull(),
    /** What replaced it, such as "Hashorn on https://desk.example.com". */
    replacedBy: text('replaced_by').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    expiresAt: at('expires_at').notNull(),
    undoneAt: at('undone_at'),
  },
  (t) => [index('clone_backups_org_created_idx').on(t.orgId, t.createdAt)],
);

/** What a pull key opens: complete config sets, or this workspace as a clone of one kind. */
export const PULL_KINDS = ['config_sets', 'test', 'move'] as const;
export type PullKind = (typeof PULL_KINDS)[number];

/**
 * Keys an admin makes so another FlowDesk can pull from this workspace, for a short time and one
 * purpose. Only the hash is kept. A key works while whoever made it is still an active admin here.
 */
export const pullKeys = pgTable(
  'pull_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    hash: text('hash').notNull(),
    kind: text('kind').$type<PullKind>().notNull(),
    /** Test copies: ticket text blanked and files left out, whatever the other side asks for. */
    maskText: boolean('mask_text').notNull().default(false),
    createdById: uuid('created_by_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    expiresAt: at('expires_at').notNull(),
    lastUsedAt: at('last_used_at'),
  },
  (t) => [index('pull_keys_org_idx').on(t.orgId, t.createdAt)],
);

/** Another FlowDesk this workspace pulls from: its address and the key made there (encrypted with SECRETS_KEY). */
export const connections = pgTable(
  'connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    url: text('url').notNull(),
    keyEncrypted: text('key_encrypted').notNull(),
    /** What the other side said when the connection was made. */
    kind: text('kind').$type<PullKind>().notNull(),
    maskText: boolean('mask_text').notNull(),
    workspace: text('workspace').notNull(),
    sourceInstance: uuid('source_instance').notNull(),
    expiresAt: at('expires_at').notNull(),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    lastPulledAt: at('last_pulled_at'),
  },
  (t) => [index('connections_org_idx').on(t.orgId, t.createdAt)],
);

/**
 * Parent and child tickets: a ticket has at most one parent (one row per child) and any number
 * of children. A parent can't be resolved while a child is still open.
 */
export const ticketLinks = pgTable(
  'ticket_links',
  {
    childId: uuid('child_id')
      .primaryKey()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('ticket_links_parent_idx').on(t.parentId)],
);

/** A ticket closed as a duplicate of another, which took over its conversation, people and work. */
export const ticketMerges = pgTable(
  'ticket_merges',
  {
    duplicateId: uuid('duplicate_id')
      .primaryKey()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    survivorId: uuid('survivor_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    mergedById: uuid('merged_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('ticket_merges_survivor_idx').on(t.survivorId), check('ticket_merges_not_itself', sql`${t.duplicateId} <> ${t.survivorId}`)],
);

/** People a ticket affects besides its requester: they read it, reply on it and hear how it goes. */
export const ticketAffected = pgTable(
  'ticket_affected',
  {
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    addedById: uuid('added_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.userId] }), index('ticket_affected_user_idx').on(t.userId)],
);

/** Time someone spent on a ticket or on one of its subtasks: exactly one of the two is set. */
export const timeEntries = pgTable(
  'time_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    ticketId: uuid('ticket_id').references(() => tickets.id, { onDelete: 'cascade' }),
    subtaskId: uuid('subtask_id').references(() => subtasks.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    minutes: integer('minutes').notNull(),
    /** The day the work was done; created_at is when it was logged. */
    workDate: date('work_date').notNull(),
    note: text('note').notNull().default(''),
    billable: boolean('billable').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.ticketId),
    index().on(t.subtaskId),
    index().on(t.orgId, t.workDate),
    index().on(t.userId, t.workDate),
    check('time_entries_one_subject', sql`num_nonnulls(${t.ticketId}, ${t.subtaskId}) = 1`),
    check('time_entries_minutes', sql`${t.minutes} between 1 and 1440`),
  ],
);

/** A running timer: one per person, so it keeps going across page loads and devices. */
export const timers = pgTable(
  'timers',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    ticketId: uuid('ticket_id').references(() => tickets.id, { onDelete: 'cascade' }),
    subtaskId: uuid('subtask_id').references(() => subtasks.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'date', precision: 3 }).notNull().defaultNow(),
  },
  (t) => [check('timers_one_subject', sql`num_nonnulls(${t.ticketId}, ${t.subtaskId}) = 1`)],
);

/** How a service is doing, best first: the order is what "worst" means. */
export const SERVICE_STATUSES = ['operational', 'degraded', 'partial_outage', 'major_outage'] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];
export const serviceStatusEnum = pgEnum('service_status', SERVICE_STATUSES);

/** Something people depend on (email, VPN), on the status page. Its status comes from its open notices. */
export const services = pgTable(
  'services',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
    visibility: visibility(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('services_org_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

/** Trouble with one or more services, from when it starts until it's resolved. */
export const statusNotices = pgTable(
  'status_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    title: text('title').notNull(),
    visibility: visibility(),
    startedAt: at('started_at').notNull(),
    resolvedAt: at('resolved_at'),
    /** The incident behind it: people with the same problem join it instead of raising their own. */
    ticketId: uuid('ticket_id').references(() => tickets.id, { onDelete: 'set null' }),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.orgId, t.resolvedAt), index().on(t.ticketId)],
);

export const noticeServices = pgTable(
  'notice_services',
  {
    noticeId: uuid('notice_id')
      .notNull()
      .references(() => statusNotices.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'cascade' }),
    status: serviceStatusEnum('status').notNull(),
    /** The worst it was, for the history. */
    peak: serviceStatusEnum('peak').notNull(),
  },
  (t) => [primaryKey({ columns: [t.noticeId, t.serviceId] }), index().on(t.serviceId)],
);

/** What the desk said about a notice, and when. The first one opens it. */
export const noticeUpdates = pgTable(
  'notice_updates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    noticeId: uuid('notice_id')
      .notNull()
      .references(() => statusNotices.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.noticeId, t.createdAt)],
);

/** People emailed when a service's status changes. */
export const serviceSubscriptions = pgTable(
  'service_subscriptions',
  {
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.userId] }), index().on(t.userId)],
);

/** One tool an agent called on the way to an answer. */
export interface AgentSessionToolCall {
  tool: string;
  label: string;
  input: unknown;
  /** False when the tool was refused or failed. */
  ok: boolean;
  error?: string;
}

/** One message of an agent session, as it was said. */
export interface AgentSessionMessage {
  role: 'user' | 'assistant';
  content: string;
  at: string;
  tools?: AgentSessionToolCall[];
  /** The agent couldn't answer (provider error). */
  failed?: boolean;
}

/**
 * A conversation with an AI agent, from the desk's Agent Panel or the portal's AgentDesk:
 * who, which agent, where, when, every message and tool call, and the tickets it raised.
 * Deleted automatically 90 days after it started.
 */
export const agentSessions = pgTable(
  'agent_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Kept when the person is deleted. */
    userName: text('user_name').notNull(),
    agentId: uuid('agent_id').references(() => aiAgents.id, { onDelete: 'set null' }),
    /** The agent's name then (AgentDesk's name in the portal). */
    agentName: text('agent_name').notNull(),
    /** 'desk': the Agent Panel. 'portal': AgentDesk. */
    surface: text('surface').$type<'desk' | 'portal'>().notNull(),
    /** The page it was opened on, such as /tickets/INC0001001. */
    page: text('page').notNull().default(''),
    messages: jsonb('messages').$type<AgentSessionMessage[]>().notNull().default([]),
    /** Numbers of the tickets it raised. */
    tickets: text('tickets').array().notNull().default([]),
    toolCalls: integer('tool_calls').notNull().default(0),
    startedAt: at('started_at').notNull().defaultNow(),
    lastActivityAt: at('last_activity_at').notNull().defaultNow(),
    /** Set when the person starts a new conversation, or after an hour without a message. */
    endedAt: at('ended_at'),
  },
  (t) => [index('agent_sessions_org_started_idx').on(t.orgId, t.startedAt), index('agent_sessions_started_idx').on(t.startedAt)],
);

export const SYSTEM_LOG_LEVELS = ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'] as const;
export type SystemLogLevel = (typeof SYSTEM_LOG_LEVELS)[number];

/**
 * What the server itself logged: warnings and errors by default (SYSTEM_LOG_LEVEL), from
 * every part of the app, including requests that failed. Kept SYSTEM_LOG_DAYS (30) days.
 * The instance's, not a workspace's: a row names the workspace it happened in when known.
 */
export const systemLogs = pgTable(
  'system_logs',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    at: at('at').notNull().defaultNow(),
    level: text('level').$type<SystemLogLevel>().notNull(),
    /** Where in the app: the logger's name, such as SlaJobs or ExceptionsHandler. */
    context: text('context').notNull().default(''),
    message: text('message').notNull(),
    stack: text('stack'),
    orgId: uuid('org_id').references(() => organisations.id, { onDelete: 'cascade' }),
  },
  (t) => [index('system_logs_at_idx').on(t.at), index('system_logs_org_at_idx').on(t.orgId, t.at)],
);

// ---------------------------------------------------------------- tickets by email

export const MAIL_SECURITY = ['tls', 'starttls', 'none'] as const;
export type MailSecurity = (typeof MAIL_SECURITY)[number];
/** An email from an address without an account here: nothing happens, or they get a requester account. */
export const UNKNOWN_SENDERS = ['ignore', 'create'] as const;
export type UnknownSenders = (typeof UNKNOWN_SENDERS)[number];
/** verified: act only on email whose sender the mail server confirmed. none: trust the From line, which anyone can write. */
export const SENDER_CHECKS = ['verified', 'none'] as const;
export type SenderCheck = (typeof SENDER_CHECKS)[number];
export const INBOUND_OUTCOMES = ['processing', 'ticket', 'comment', 'ignored', 'failed', 'held'] as const;
export type InboundOutcome = (typeof INBOUND_OUTCOMES)[number];

/** The support mailbox whose emails become tickets: one per workspace, read over IMAP. */
export const mailboxes = pgTable('mailboxes', {
  orgId: uuid('org_id')
    .primaryKey()
    .references(() => organisations.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(true),
  /** Where people write, and the Reply-To of ticket emails. */
  address: text('address').notNull(),
  host: text('host').notNull(),
  port: integer('port').notNull(),
  security: text('security').$type<MailSecurity>().notNull(),
  username: text('username').notNull(),
  /** AES-256-GCM with SECRETS_KEY; never sent back to the browser. */
  passwordEncrypted: text('password_encrypted').notNull(),
  folder: text('folder').notNull().default('INBOX'),
  unknownSenders: text('unknown_senders').$type<UnknownSenders>().notNull().default('ignore'),
  senderCheck: text('sender_check').$type<SenderCheck>().notNull().default('verified'),
  /** The name the mail server signs its own checks with (the start of Authentication-Results). Null: none is trusted yet. */
  authServer: text('auth_server'),
  /** How far it was read: the last message's UID, valid while the folder keeps its UIDVALIDITY. */
  uidValidity: text('uid_validity'),
  lastUid: integer('last_uid').notNull().default(0),
  /** Emails that arrived before this are left alone. */
  since: at('since').notNull().defaultNow(),
  lastPollAt: at('last_poll_at'),
  lastOkAt: at('last_ok_at'),
  /** Why the last poll failed; null when it worked. */
  lastError: text('last_error'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Every email read from the mailbox, and what became of it. Each Message-ID is handled once. */
export const inboundEmails = pgTable(
  'inbound_emails',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    messageId: text('message_id').notNull(),
    fromAddress: text('from_address').notNull().default(''),
    subject: text('subject').notNull().default(''),
    outcome: text('outcome').$type<InboundOutcome>().notNull().default('processing'),
    /** Why it was ignored or failed, or what was left out (an attachment). */
    note: text('note'),
    ticketId: uuid('ticket_id').references(() => tickets.id, { onDelete: 'set null' }),
    attempts: integer('attempts').notNull().default(1),
    /** Where it is in the mailbox, to read it again when an admin lets a held one in. */
    uid: integer('uid'),
    uidValidity: text('uid_validity'),
    receivedAt: at('received_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('inbound_emails_org_message_uq').on(t.orgId, t.messageId), index('inbound_emails_org_created_idx').on(t.orgId, t.createdAt)],
);

/** The Message-IDs of a ticket's emails, sent and received, so a reply finds its ticket. */
export const emailThreads = pgTable(
  'email_threads',
  {
    orgId: orgId(),
    messageId: text('message_id').notNull(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.messageId] }), index().on(t.ticketId)],
);

// ---------------------------------------------------------------- HR
// Employee records are closed to everyone but HR people, the employee and (in part) their managers.
// Only src/hr may read these tables (hr/hr-tables.spec.ts), and a clone leaves them behind.

/** How a company is divided up. Not a group: groups route tickets, and one person can be in several. */
export const departments = pgTable(
  'departments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('departments_org_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

export const EMPLOYMENT_TYPES = ['permanent', 'fixed_term', 'intern', 'contractor'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export const employmentTypeEnum = pgEnum('employment_type', EMPLOYMENT_TYPES);
/** notice: they've resigned or been told, and still work here. */
export const EMPLOYEE_STATUSES = ['active', 'notice', 'left'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];
export const employeeStatusEnum = pgEnum('employee_status', EMPLOYEE_STATUSES);

/** Someone who works for the company. They may be here before their account is made, and stay after it's switched off. */
export const employees = pgTable(
  'employees',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** EMP0001001: counted per workspace (organisations.employee_counter). */
    number: text('number').notNull(),
    name: text('name').notNull(),
    /** Stored normalized, like an account's. */
    workEmail: text('work_email'),
    workPhone: text('work_phone').notNull().default(''),
    jobTitle: text('job_title').notNull().default(''),
    departmentId: uuid('department_id').references(() => departments.id),
    location: text('location').notNull().default(''),
    /** Who they report to. HR access rests on it, so a loop is refused (EmployeesService). */
    managerId: uuid('manager_id').references((): AnyPgColumn => employees.id),
    /** Their account: what lets them see their own record. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    type: employmentTypeEnum('type').notNull().default('permanent'),
    status: employeeStatusEnum('status').notNull().default('active'),
    joinedOn: date('joined_on'),
    probationEndsOn: date('probation_ends_on'),
    lastWorkingDay: date('last_working_day'),
    /** Whose working days and holidays they follow; empty for the one in hr_settings. */
    calendarId: uuid('calendar_id').references(() => businessCalendars.id, { onDelete: 'set null' }),
    /** Who decides for them on their team's requests while they're on leave. */
    standInId: uuid('stand_in_id').references((): AnyPgColumn => employees.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('employees_org_number_uq').on(t.orgId, t.number),
    uniqueIndex('employees_org_email_uq').on(t.orgId, t.workEmail),
    uniqueIndex('employees_user_uq').on(t.userId),
    index().on(t.managerId),
    index().on(t.departmentId),
  ],
);

/** Date of birth, home address, emergency contact, bank account, PAN and UAN: one encrypted value (SECRETS_KEY). */
export const employeePrivate = pgTable('employee_private', {
  employeeId: uuid('employee_id')
    .primaryKey()
    .references(() => employees.id, { onDelete: 'cascade' }),
  orgId: orgId(),
  data: text('data').notNull(),
  updatedAt: updatedAt(),
});

export const CORRECTION_STATES = ['open', 'done', 'declined'] as const;
export type CorrectionState = (typeof CORRECTION_STATES)[number];
export const correctionStateEnum = pgEnum('correction_state', CORRECTION_STATES);

/** What an employee says is wrong in their record. What they wrote may be private, so it's encrypted too. */
export const employeeCorrections = pgTable(
  'employee_corrections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    message: text('message').notNull(),
    state: correctionStateEnum('state').notNull().default('open'),
    /** HR's answer, encrypted as well. */
    reply: text('reply'),
    decidedById: uuid('decided_by_id').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: at('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.orgId, t.state), index().on(t.employeeId)],
);

/**
 * What was done with employee records: edits, who opened private details, who was given the hr role.
 * Apart from audit_log, which clones carry and more people read. Private values are never in it,
 * only which ones changed.
 */
export const hrLog = pgTable(
  'hr_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** The employee it's about; null for the hr role and departments. */
    employeeId: uuid('employee_id').references(() => employees.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    /** Their name then, so the log still says who after an account is gone. */
    actorName: text('actor_name').notNull(),
    action: text('action').notNull(),
    changes: jsonb('changes').$type<Record<string, { from: unknown; to: unknown }>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.employeeId, t.createdAt), index().on(t.orgId, t.createdAt)],
);

/** How this workspace runs HR. Made the first time it's needed; its counters number HR's own records. */
export const hrSettings = pgTable('hr_settings', {
  orgId: uuid('org_id')
    .primaryKey()
    .references(() => organisations.id, { onDelete: 'cascade' }),
  /** The month a leave year starts in: 4 for April to March. */
  leaveYearStart: integer('leave_year_start').notNull().default(1),
  calendarId: uuid('calendar_id').references(() => businessCalendars.id, { onDelete: 'set null' }),
  leaveCounter: integer('leave_counter').notNull().default(1000),
  openingCounter: integer('opening_counter').notNull().default(1000),
  /** A leaver's account goes off after their last day. */
  switchOffLeavers: boolean('switch_off_leavers').notNull().default(true),
  /** How long records are kept after someone leaves; empty until HR decides. */
  retentionMonths: integer('retention_months'),
  /** Attendance is kept from this day; empty means it isn't. */
  attendanceSince: date('attendance_since'),
  /** Whether people check in here, or it all comes from a file. */
  selfCheckIn: boolean('self_check_in').notNull().default(true),
  /** This long after the calendar's start counts as late. */
  graceMinutes: integer('grace_minutes').notNull().default(15),
  /** Less than this is a short day. */
  fullDayMinutes: integer('full_day_minutes').notNull().default(480),
  /** Whether a day someone was absent without leave isn't paid. */
  absencesUnpaid: boolean('absences_unpaid').notNull().default(false),
  /** Candidates turned down or withdrawn are deleted after this many months; empty keeps them. */
  candidateMonths: integer('candidate_months'),
  updatedAt: updatedAt(),
});

// ---- Leave

export const LEAVE_ACCRUALS = ['yearly', 'monthly', 'none'] as const;
export type LeaveAccrual = (typeof LEAVE_ACCRUALS)[number];
export const leaveAccrualEnum = pgEnum('leave_accrual', LEAVE_ACCRUALS);

export const leaveTypes = pgTable(
  'leave_types',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    paid: boolean('paid').notNull().default(true),
    /** none: there's no balance to run out of, as with unpaid leave. */
    accrual: leaveAccrualEnum('accrual').notNull().default('yearly'),
    yearlyDays: numeric('yearly_days', { precision: 6, scale: 2, mode: 'number' }).notNull().default(0),
    /** What's kept at the end of a leave year; the rest lapses. */
    carryForwardDays: numeric('carry_forward_days', { precision: 6, scale: 2, mode: 'number' }).notNull().default(0),
    halfDays: boolean('half_days').notNull().default(true),
    /** Whether HR wants a document, such as a medical certificate. */
    documentNeeded: boolean('document_needed').notNull().default(false),
    employmentTypes: employmentTypeEnum('employment_types').array().notNull().default(['permanent', 'fixed_term', 'intern']),
    /** Nothing builds up before this day: the one it was added on. */
    startsOn: date('starts_on').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('leave_types_org_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

export const LEAVE_STATES = ['pending', 'approved', 'declined', 'cancelled'] as const;
export type LeaveState = (typeof LEAVE_STATES)[number];
export const leaveStateEnum = pgEnum('leave_state', LEAVE_STATES);

export const leaveRequests = pgTable(
  'leave_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** LVE0001001, from hr_settings.leave_counter. */
    number: text('number').notNull(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    typeId: uuid('type_id')
      .notNull()
      .references(() => leaveTypes.id),
    fromDay: date('from_day').notNull(),
    toDay: date('to_day').notNull(),
    /** The first day is only its second half; the last, only its first. For one day, either makes it half. */
    halfStart: boolean('half_start').notNull().default(false),
    halfEnd: boolean('half_end').notNull().default(false),
    /** Working days it takes, as they were when it was asked for. */
    days: numeric('days', { precision: 6, scale: 2, mode: 'number' }).notNull(),
    /** Encrypted: it may be medical. HR and the employee only. */
    reason: text('reason'),
    state: leaveStateEnum('state').notNull().default('pending'),
    /** Encrypted, like the reason. */
    note: text('note'),
    decidedById: uuid('decided_by_id').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: at('decided_at'),
    remindedAt: at('reminded_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('leave_requests_org_number_uq').on(t.orgId, t.number), index().on(t.employeeId, t.fromDay), index().on(t.orgId, t.state)],
);

export const LEAVE_ENTRY_KINDS = ['opening', 'accrued', 'lapsed', 'used', 'returned', 'adjusted'] as const;
export type LeaveEntryKind = (typeof LEAVE_ENTRY_KINDS)[number];
export const leaveEntryKindEnum = pgEnum('leave_entry_kind', LEAVE_ENTRY_KINDS);

/** Days added to or taken from a balance. Never changed or deleted: a balance is their sum, so each can be explained. */
export const leaveEntries = pgTable(
  'leave_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    typeId: uuid('type_id')
      .notNull()
      .references(() => leaveTypes.id),
    kind: leaveEntryKindEnum('kind').notNull(),
    /** Less than 0 for days taken away. */
    days: numeric('days', { precision: 6, scale: 2, mode: 'number' }).notNull(),
    /** The day it counts from: which leave year it's in follows. */
    day: date('day').notNull(),
    requestId: uuid('request_id').references(() => leaveRequests.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull().default(''),
    /** What the system adds once, such as accrued:2026-04. Null for what people add. */
    key: text('key'),
    actorName: text('actor_name').notNull().default('FlowDesk'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('leave_entries_key_uq').on(t.employeeId, t.typeId, t.key), index().on(t.employeeId, t.day), index().on(t.requestId)],
);

// ---- Joining and leaving

export const CHECKLIST_KINDS = ['joining', 'leaving'] as const;
export const checklistKindEnum = pgEnum('checklist_kind', CHECKLIST_KINDS);
export const TASK_OWNERS = ['hr', 'manager', 'employee', 'it'] as const;
export const taskOwnerEnum = pgEnum('task_owner', TASK_OWNERS);
export interface ChecklistStep {
  title: string;
  owner: (typeof TASK_OWNERS)[number];
  /** Days from the first or last day. */
  days: number;
  /** For IT's: the group that gets the subtask. */
  groupId: string | null;
}

export const checklistTemplates = pgTable(
  'checklist_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    kind: checklistKindEnum('kind').notNull(),
    name: text('name').notNull(),
    steps: jsonb('steps').$type<ChecklistStep[]>().notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.orgId)],
);

export const checklists = pgTable(
  'checklists',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    kind: checklistKindEnum('kind').notNull(),
    name: text('name').notNull(),
    /** Their first or last day, which the tasks' dates come from. */
    day: date('day').notNull(),
    /** The request IT's tasks are subtasks of. */
    ticketId: uuid('ticket_id').references(() => tickets.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('checklists_employee_kind_day_uq').on(t.employeeId, t.kind, t.day), index().on(t.orgId)],
);

export const checklistTasks = pgTable(
  'checklist_tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    checklistId: uuid('checklist_id')
      .notNull()
      .references(() => checklists.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    owner: taskOwnerEnum('owner').notNull(),
    dueOn: date('due_on').notNull(),
    subtaskId: uuid('subtask_id').references(() => subtasks.id, { onDelete: 'set null' }),
    doneAt: at('done_at'),
    doneByName: text('done_by_name'),
    remindedAt: at('reminded_at'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index().on(t.checklistId), index().on(t.orgId, t.dueOn)],
);

export const HR_DOCUMENT_KINDS = ['contract', 'offer', 'identity', 'certificate', 'medical', 'payslip', 'other'] as const;
export type HrDocumentKind = (typeof HR_DOCUMENT_KINDS)[number];
export const hrDocumentKindEnum = pgEnum('hr_document_kind', HR_DOCUMENT_KINDS);

/** Files about an employee, encrypted in the storage folder under hr/. */
export const hrDocuments = pgTable(
  'hr_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    kind: hrDocumentKindEnum('kind').notNull(),
    name: text('name').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    size: integer('size').notNull(),
    storageKey: text('storage_key').notNull(),
    /** Whether the employee sees it as well as HR. */
    shared: boolean('shared').notNull().default(false),
    expiresOn: date('expires_on'),
    /** A payslip's month, as 2026-12. */
    period: text('period'),
    remindedAt: at('reminded_at'),
    uploadedById: uuid('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
    uploadedByName: text('uploaded_by_name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.employeeId, t.createdAt), index().on(t.orgId, t.expiresOn), index().on(t.orgId, t.period)],
);

// ---- Attendance

/** When someone came in and left on one day. An open one has no check-out. */
export const attendanceDays = pgTable(
  'attendance_days',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    /** The day they came in, for a night shift too. */
    day: date('day').notNull(),
    checkIn: at('check_in').notNull(),
    checkOut: at('check_out'),
    /** self, correction, hr or import: how the times got here. */
    source: text('source').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('attendance_days_employee_day_uq').on(t.employeeId, t.day), index().on(t.orgId, t.day)],
);

export const ATTENDANCE_STATES = ['pending', 'approved', 'declined'] as const;
export const attendanceStateEnum = pgEnum('attendance_state', ATTENDANCE_STATES);

export const attendanceCorrections = pgTable(
  'attendance_corrections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    checkIn: at('check_in').notNull(),
    checkOut: at('check_out').notNull(),
    /** Encrypted: it may be about health. */
    reason: text('reason').notNull(),
    state: attendanceStateEnum('state').notNull().default('pending'),
    note: text('note').notNull().default(''),
    decidedByName: text('decided_by_name'),
    decidedAt: at('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.employeeId, t.day), index().on(t.orgId, t.state)],
);

// ---- Pay

/** Rates and limits HR enters, each with the day it starts. None is written in the code. */
export type PayRateData =
  | { kind: 'pf'; employeePercent: number; employerPercent: number; pensionPercent: number; wageCeiling: number | null; capped: boolean; rounding: 'nearest' | 'up' | 'none' }
  | { kind: 'esi'; employeePercent: number; employerPercent: number; wageLimit: number | null; rounding: 'nearest' | 'up' | 'none' }
  | { kind: 'professional_tax'; slabs: { from: number; amount: number; specialAmount: number | null }[]; specialMonth: number | null }
  | { kind: 'income_tax'; standardDeduction: number; slabs: { from: number; percent: number }[]; rebateUpTo: number | null; marginalRelief: boolean; cessPercent: number; surchargeOver: number | null };
export type PayRateKind = PayRateData['kind'];
export const payRateKindEnum = pgEnum('pay_rate_kind', ['pf', 'esi', 'professional_tax', 'income_tax']);
export const payRates = pgTable(
  'pay_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    kind: payRateKindEnum('kind').notNull(),
    /** Which state or regime; empty for PF and ESI. */
    name: text('name').notNull().default(''),
    startsOn: date('starts_on').notNull(),
    data: jsonb('data').$type<PayRateData>().notNull(),
    addedByName: text('added_by_name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('pay_rates_start_uq').on(t.orgId, t.kind, t.name, t.startsOn)],
);

export const payKindEnum = pgEnum('pay_kind', ['earning', 'deduction']);
/** What pay is made of here, such as basic pay or an allowance. */
export const payComponents = pgTable(
  'pay_components',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    kind: payKindEnum('kind').notNull(),
    prorated: boolean('prorated').notNull(),
    taxable: boolean('taxable').notNull(),
    countsForPf: boolean('counts_for_pf').notNull(),
    countsForEsi: boolean('counts_for_esi').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('pay_components_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

/** What someone is paid from the first of a month. The amounts are encrypted. */
export const salaries = pgTable(
  'salaries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    startsOn: date('starts_on').notNull(),
    data: text('data').notNull(),
    addedByName: text('added_by_name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('salaries_start_uq').on(t.employeeId, t.startsOn)],
);

export const payRunStateEnum = pgEnum('pay_run_state', ['draft', 'finished']);
export const payRuns = pgTable(
  'pay_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    /** As 2026-12. */
    month: text('month').notNull(),
    state: payRunStateEnum('state').notNull().default('draft'),
    calculatedAt: at('calculated_at'),
    finishedAt: at('finished_at'),
    finishedByName: text('finished_by_name'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('pay_runs_month_uq').on(t.orgId, t.month)],
);

/** Something paid or taken once, in one month. Name and amount are encrypted. */
export const payExtras = pgTable(
  'pay_extras',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    runId: uuid('run_id')
      .notNull()
      .references(() => payRuns.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    data: text('data').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.runId), index().on(t.employeeId)],
);

/** One person's month as it was worked out, encrypted. */
export const paySlips = pgTable(
  'pay_slips',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    runId: uuid('run_id')
      .notNull()
      .references(() => payRuns.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    data: text('data').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('pay_slips_run_uq').on(t.runId, t.employeeId), index().on(t.employeeId)],
);

// ---- Goals and reviews

export const GOAL_STATES = ['open', 'done', 'dropped'] as const;
export const goalStateEnum = pgEnum('goal_state', GOAL_STATES);
export const goals = pgTable(
  'goals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    detail: text('detail').notNull().default(''),
    dueOn: date('due_on'),
    progress: integer('progress').notNull().default(0),
    state: goalStateEnum('state').notNull().default('open'),
    addedByName: text('added_by_name').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.employeeId, t.state)],
);

/** A round of reviews, such as a half-year. Its questions and scale stay as they were when it opened. */
export const reviewCycles = pgTable(
  'review_cycles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    name: text('name').notNull(),
    fromDay: date('from_day').notNull(),
    toDay: date('to_day').notNull(),
    selfDue: date('self_due').notNull(),
    managerDue: date('manager_due').notNull(),
    selfQuestions: jsonb('self_questions').$type<string[]>().notNull(),
    managerQuestions: jsonb('manager_questions').$type<string[]>().notNull(),
    /** Lowest first; empty for reviews without a rating. */
    ratings: jsonb('ratings').$type<string[]>().notNull(),
    closedAt: at('closed_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('review_cycles_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

/** One person's review in a cycle. What's written is encrypted. */
export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    cycleId: uuid('cycle_id')
      .notNull()
      .references(() => reviewCycles.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    self: text('self'),
    selfDoneAt: at('self_done_at'),
    manager: text('manager'),
    /** From then on the employee sees it. */
    managerDoneAt: at('manager_done_at'),
    managerName: text('manager_name'),
    reply: text('reply'),
    readAt: at('read_at'),
    selfRemindedAt: at('self_reminded_at'),
    managerRemindedAt: at('manager_reminded_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('reviews_cycle_uq').on(t.cycleId, t.employeeId), index().on(t.employeeId)],
);

// ---- Hiring

export const OPENING_STATES = ['open', 'paused', 'closed'] as const;
export const openingStateEnum = pgEnum('opening_state', OPENING_STATES);
export const jobOpenings = pgTable(
  'job_openings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    number: text('number').notNull(),
    title: text('title').notNull(),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    location: text('location').notNull().default(''),
    type: employmentTypeEnum('type').notNull().default('permanent'),
    description: text('description').notNull().default(''),
    positions: integer('positions').notNull().default(1),
    /** Sees its candidates, as HR does, except what they're offered. */
    hiringManagerId: uuid('hiring_manager_id').references(() => employees.id, { onDelete: 'set null' }),
    state: openingStateEnum('state').notNull().default('open'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('job_openings_number_uq').on(t.orgId, t.number)],
);

export const CANDIDATE_STAGES = ['new', 'screening', 'interview', 'offer', 'hired', 'rejected', 'withdrawn'] as const;
export type CandidateStage = (typeof CANDIDATE_STAGES)[number];
export const candidateStageEnum = pgEnum('candidate_stage', CANDIDATE_STAGES);
export const offerStateEnum = pgEnum('offer_state', ['made', 'accepted', 'declined']);
export const candidates = pgTable(
  'candidates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    openingId: uuid('opening_id')
      .notNull()
      .references(() => jobOpenings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Email, phone and where they came from, encrypted. */
    contact: text('contact').notNull(),
    stage: candidateStageEnum('stage').notNull().default('new'),
    /** When they were turned down, withdrew or were hired: how long they're kept counts from here. */
    decidedAt: at('decided_at'),
    /** The CV, encrypted in the storage folder like HR documents. */
    storageKey: text('storage_key'),
    fileName: text('file_name'),
    mimeType: text('mime_type'),
    size: integer('size'),
    /** Pay, start and terms, encrypted. HR only. */
    offer: text('offer'),
    offerState: offerStateEnum('offer_state'),
    employeeId: uuid('employee_id').references(() => employees.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.openingId, t.stage), index().on(t.orgId, t.decidedAt), index().on(t.employeeId)],
);

/** What happened with a candidate and what people noted, encrypted. */
export const candidateNotes = pgTable(
  'candidate_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    authorName: text('author_name').notNull(),
    text: text('text').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.candidateId, t.createdAt)],
);

export const interviews = pgTable(
  'interviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => candidates.id, { onDelete: 'cascade' }),
    startsAt: at('starts_at').notNull(),
    minutes: integer('minutes').notNull(),
    place: text('place').notNull().default(''),
    cancelledAt: at('cancelled_at'),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.candidateId, t.startsAt)],
);

export const VERDICTS = ['yes', 'unsure', 'no'] as const;
export const verdictEnum = pgEnum('interview_verdict', VERDICTS);
/** Who interviews, and what they thought. The note is encrypted. */
export const interviewers = pgTable(
  'interviewers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: orgId(),
    interviewId: uuid('interview_id')
      .notNull()
      .references(() => interviews.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    verdict: verdictEnum('verdict'),
    note: text('note'),
    givenAt: at('given_at'),
    remindedAt: at('reminded_at'),
  },
  (t) => [uniqueIndex('interviewers_uq').on(t.interviewId, t.employeeId), index().on(t.employeeId)],
);
