// ITSM data model (ITSM-2). drizzle-kit generates the migrations from this file.
// Authentication state for @nestjs/authentication lives in ./auth-schema.ts.
import {
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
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

/** list_editor chooses the columns everyone sees on each list. */
export const ROLES = ['requester', 'agent', 'approver', 'manager', 'admin', 'list_editor'] as const;
export type Role = (typeof ROLES)[number];
export const roleEnum = pgEnum('role', ROLES);

/** What a person shows the desk: whether to route work to them now. */
export const AVAILABILITY = ['available', 'busy', 'away', 'offline'] as const;
export type Availability = (typeof AVAILABILITY)[number];
export const availabilityEnum = pgEnum('availability', AVAILABILITY);

/** The tables an admin grants per role, and how far: none, read, or read and write. */
export const ACCESS_TABLES = ['incidents', 'requests', 'subtasks', 'users', 'groups', 'categories', 'catalog', 'knowledge', 'reports', 'slas'] as const;
export type AccessTable = (typeof ACCESS_TABLES)[number];
/** Nothing in FlowDesk is deleted: people are deactivated and articles archived, which are writes. */
export const ACL_OPERATIONS = ['read', 'create', 'write'] as const;
export type AclOperation = (typeof ACL_OPERATIONS)[number];
export const aclOperationEnum = pgEnum('acl_operation', ACL_OPERATIONS);
/** Which tickets a rule covers. Other tables only use 'all'. */
export const ACL_CONDITIONS = ['all', 'requested_by_me', 'my_groups', 'assigned_to_me', 'awaiting_my_approval'] as const;
export type AclCondition = (typeof ACL_CONDITIONS)[number];
export const aclConditionEnum = pgEnum('acl_condition', ACL_CONDITIONS);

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
export type ApprovalState = (typeof APPROVAL_STATES)[number];
export const approvalStateEnum = pgEnum('approval_state', APPROVAL_STATES);
export const slaKindEnum = pgEnum('sla_kind', ['response', 'resolution']);
export const KB_STATUSES = ['draft', 'published', 'archived'] as const;
/** A subtask's life: worked by its group, then complete, or cancelled when it's no longer needed. */
export const SUBTASK_STATUSES = ['open', 'in_progress', 'on_hold', 'complete', 'cancelled'] as const;
export type SubtaskStatus = (typeof SUBTASK_STATUSES)[number];
export const subtaskStatusEnum = pgEnum('subtask_status', SUBTASK_STATUSES);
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

export const organisations = pgTable('organisations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  kind: orgKindEnum('kind').notNull().default('company'),
  /** The last ticket and subtask numbers used: each workspace counts from 1001. */
  ticketCounter: integer('ticket_counter').notNull().default(1000),
  subtaskCounter: integer('subtask_counter').notNull().default(1000),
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
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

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
}, (t) => [index().on(t.orgId)]);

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
  /** Values of the columns admins added to this table (table_fields), by key. */
  custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('groups_org_name_uq').on(t.orgId, t.name)]);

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
    /** Values of the columns admins added to this table (table_fields), by key. */
    custom: jsonb('custom').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  // One active definition per priority and ticket type; old ones stay for the tickets that used them.
  (t) => [uniqueIndex('sla_policies_priority_type_uq').on(t.orgId, t.priority, t.ticketType).where(sql`${t.active}`)],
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
    index().on(t.createdAt),
  ],
);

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

export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    approverId: uuid('approver_id')
      .notNull()
      .references(() => users.id),
    /** Position in the chain, copied from the catalog item when the request was raised. */
    step: integer('step').notNull().default(1),
    state: approvalStateEnum('state').notNull().default('pending'),
    comment: text('comment'),
    decidedAt: at('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.ticketId), index().on(t.approverId, t.state)],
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

/** Title words weigh more than body words. The search query must use this same expression to use the index. */
export function kbSearchVector(title: AnyPgColumn | SQL, body: AnyPgColumn | SQL) {
  return sql`(setweight(to_tsvector('english', ${title}), 'A') || setweight(to_tsvector('english', ${body}), 'B'))`;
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
