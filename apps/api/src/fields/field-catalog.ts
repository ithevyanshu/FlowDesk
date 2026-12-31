// The fields each table has, and the rules that decide whether a field shows and must be filled.
// Pure: no I/O, so the web app's copy of these rules can be checked against the tests.
import { ASSET_STATUSES, CHANGE_STATUSES, COMPANY_STATUSES, DEAL_STAGE_KINDS, KB_STATUSES, PROBLEM_STATUSES, SUBTASK_STATUSES, TICKET_STATUSES, type AccessTable, type CustomFieldType, type FieldStateRule } from '../database/schema.js';

/** The tables admins can shape: every table of records. */
export const CUSTOM_TABLES = ['incidents', 'requests', 'subtasks', 'problems', 'changes', 'assets', 'companies', 'contacts', 'deals', 'users', 'groups', 'categories', 'catalog', 'knowledge', 'slas'] as const satisfies readonly AccessTable[];
export type CustomTable = (typeof CUSTOM_TABLES)[number];

/** What a field holds. A reference leads to another record; a list holds several values. */
export type FieldKind = CustomFieldType | 'datetime' | 'reference' | 'list';

export interface BuiltInField {
  key: string;
  label: string;
  /** The record's property that holds the value. */
  prop: string;
  kind: FieldKind;
  /** References: what they lead to. */
  ref?: string;
  /** Always shown and always filled: the record can't exist without it. Its settings can't change. */
  core?: boolean;
  /** On the form that creates a record. */
  onCreate: boolean;
  /** Can be changed once the record exists, so a rule can ask for it then. */
  onUpdate: boolean;
  /** Lists get its value in a row's `more`, by this key (list-fields.ts), and can show, sort and filter by it. */
  listed?: boolean;
}

/** A field FlowDesk keeps, or that has its own place on the page: shown among the table's fields, with nothing to set. */
export interface FixedField {
  key: string;
  label: string;
  prop: string;
  kind: FieldKind;
  ref?: string;
  listed?: boolean;
  /** Only for people who may read this table: the value comes from it. */
  needs?: AccessTable;
}

type More = { ref?: string; listed?: boolean; onCreate?: boolean; onUpdate?: boolean };
const core = (key: string, label: string, kind: FieldKind = 'text', prop = key, more: More = {}): BuiltInField => ({ key, label, prop, kind, core: true, onCreate: true, onUpdate: true, ...more });
const field = (key: string, label: string, kind: FieldKind, prop = key, more: More = {}): BuiltInField => ({ key, label, prop, kind, onCreate: true, onUpdate: true, ...more });
const fixed = (key: string, label: string, kind: FieldKind, prop = key, more: Omit<FixedField, 'key' | 'label' | 'kind' | 'prop'> = {}): FixedField => ({ key, label, prop, kind, ...more });

const LISTED = { listed: true } as const;
const USER = { ref: 'Users' } as const;
const GROUP = { ref: 'Groups' } as const;
const COMPANY = { ref: 'Companies', needs: 'companies' } as const;
const NUMBER = fixed('number', 'Number', 'text');
const SYS_ID = fixed('sys_id', 'Sys ID', 'text', 'id');
const CREATED_BY = fixed('created_by', 'Created by', 'reference', 'createdById', { ...USER, ...LISTED });
const description = (more: More = {}) => field('description', 'Description', 'textarea', 'description', { ...LISTED, ...more });
/** `listed` where a list doesn't have the dates as columns of its own. */
const dates = (created: string, listed = false) => [
  fixed('opened', created, 'datetime', 'createdAt', { listed }),
  fixed('updated', 'Updated', 'datetime', 'updatedAt', { listed }),
];

const ticketFields: BuiltInField[] = [
  core('title', 'Title'),
  description({ onUpdate: false }),
  core('priority', 'Priority', 'choice'),
  field('category', 'Category', 'reference', 'categoryId', { ref: 'Categories' }),
  field('group', 'Assignment group', 'reference', 'assignedGroupId', { ...GROUP, onCreate: false }),
  field('assignee', 'Assigned to', 'reference', 'assigneeId', { ...USER, onCreate: false }),
];
const ticketFixed = (more: FixedField[] = []): FixedField[] => [
  NUMBER,
  SYS_ID,
  fixed('type', 'Type', 'choice'),
  fixed('status', 'Status', 'choice'),
  fixed('requester', 'Requester', 'reference', 'requesterId', USER),
  fixed('company', 'Company', 'reference', 'companyId', COMPANY),
  fixed('contact', 'Contact', 'reference', 'contactId', { ref: 'Contacts', needs: 'contacts' }),
  ...more,
  fixed('hold_reason', 'On hold reason', 'textarea', 'onHoldReason', LISTED),
  fixed('resolution_note', 'Resolution note', 'textarea', 'resolutionNote', LISTED),
  fixed('first_response', 'First response', 'datetime', 'firstRespondedAt', LISTED),
  fixed('resolved', 'Resolved', 'datetime', 'resolvedAt', LISTED),
  fixed('closed', 'Closed', 'datetime', 'closedAt', LISTED),
  CREATED_BY,
  ...dates('Opened'),
];

export const TABLES: Record<CustomTable, { label: string; states: readonly string[]; fields: BuiltInField[]; fixed: FixedField[] }> = {
  incidents: {
    label: 'Incidents',
    states: TICKET_STATUSES.filter((s) => s !== 'pending_approval'),
    fields: ticketFields,
    fixed: ticketFixed([fixed('problem', 'Problem', 'reference', 'problemId', { ref: 'Problems', needs: 'problems', ...LISTED })]),
  },
  requests: {
    label: 'Service requests',
    states: TICKET_STATUSES,
    fields: ticketFields,
    fixed: ticketFixed([
      fixed('catalog_item', 'Catalog item', 'reference', 'catalogItemId', { ref: 'Catalog items', ...LISTED }),
      fixed('answers', 'Answers to the item’s questions', 'list', 'formData'),
      fixed('rejection_reason', 'Rejection reason', 'textarea', 'rejectionReason', LISTED),
    ]),
  },
  subtasks: {
    label: 'Subtasks',
    states: SUBTASK_STATUSES,
    fields: [
      core('title', 'Title'),
      description(),
      core('priority', 'Priority', 'choice'),
      core('group', 'Assignment group', 'reference', 'assignedGroupId', GROUP),
      field('assignee', 'Assigned to', 'reference', 'assigneeId', USER),
    ],
    fixed: [
      NUMBER,
      SYS_ID,
      fixed('status', 'Status', 'choice'),
      fixed('parent', 'Parent', 'reference', 'parentId', { ref: 'Incidents and requests' }),
      fixed('hold_reason', 'On hold reason', 'textarea', 'onHoldReason', LISTED),
      fixed('close_note', 'Closing note', 'textarea', 'closeNote', LISTED),
      fixed('closed', 'Closed', 'datetime', 'closedAt'),
      CREATED_BY,
      ...dates('Opened'),
    ],
  },
  problems: {
    label: 'Problems',
    states: PROBLEM_STATUSES,
    fields: [
      core('title', 'Title'),
      description(),
      core('priority', 'Priority', 'choice'),
      field('group', 'Assignment group', 'reference', 'assignedGroupId', GROUP),
      field('assignee', 'Assigned to', 'reference', 'assigneeId', USER),
      field('root_cause', 'Root cause', 'textarea', 'rootCause', { ...LISTED, onCreate: false }),
      field('workaround', 'Workaround', 'textarea', 'workaround', { ...LISTED, onCreate: false }),
    ],
    fixed: [
      NUMBER,
      SYS_ID,
      fixed('status', 'Status', 'choice'),
      fixed('article', 'Knowledge article', 'reference', 'articleId', { ref: 'Knowledge articles', needs: 'knowledge', ...LISTED }),
      fixed('resolution_note', 'Resolution note', 'textarea', 'resolutionNote', LISTED),
      fixed('resolved', 'Resolved', 'datetime', 'resolvedAt'),
      fixed('closed', 'Closed', 'datetime', 'closedAt', LISTED),
      CREATED_BY,
      ...dates('Opened'),
    ],
  },
  changes: {
    label: 'Changes',
    states: CHANGE_STATUSES,
    fields: [
      core('title', 'Title'),
      core('type', 'Type', 'choice'),
      core('risk', 'Risk', 'choice'),
      core('impact', 'Impact', 'choice'),
      description(),
      field('services', 'Affected services', 'list'),
      field('planned_start', 'Planned start', 'datetime', 'plannedStart'),
      field('planned_end', 'Planned end', 'datetime', 'plannedEnd'),
      field('implementation_plan', 'Implementation plan', 'textarea', 'implementationPlan', LISTED),
      field('backout_plan', 'Backout plan', 'textarea', 'backoutPlan', LISTED),
      field('test_plan', 'Test plan', 'textarea', 'testPlan', LISTED),
      field('group', 'Assignment group', 'reference', 'assignedGroupId', GROUP),
      field('assignee', 'Assigned to', 'reference', 'assigneeId', USER),
    ],
    fixed: [
      NUMBER,
      SYS_ID,
      fixed('status', 'Status', 'choice'),
      fixed('template', 'Template', 'reference', 'templateId', { ref: 'Change templates', ...LISTED }),
      fixed('override_reason', 'Reason to go ahead in a blackout', 'textarea', 'overrideReason', LISTED),
      fixed('outcome', 'Outcome', 'choice', 'outcome', LISTED),
      fixed('close_note', 'Closing note', 'textarea', 'closeNote', LISTED),
      fixed('started', 'Started', 'datetime', 'startedAt', LISTED),
      fixed('finished', 'Finished', 'datetime', 'finishedAt', LISTED),
      fixed('closed', 'Closed', 'datetime', 'closedAt', LISTED),
      CREATED_BY,
      ...dates('Opened'),
    ],
  },
  assets: {
    label: 'Assets',
    states: ASSET_STATUSES,
    fields: [
      core('tag', 'Asset tag'),
      core('name', 'Name'),
      core('class', 'Class', 'reference', 'class', { ref: 'Asset classes' }),
      field('serial', 'Serial number', 'text'),
      field('owner', 'Owner', 'reference', 'ownerId', USER),
      field('support_group', 'Support group', 'reference', 'supportGroupId', GROUP),
      field('location', 'Location', 'text'),
      description(),
    ],
    fixed: [
      SYS_ID,
      fixed('status', 'Status', 'choice'),
      fixed('company', 'Company', 'reference', 'companyId', COMPANY),
      fixed('attributes', 'The class’s own fields', 'list', 'attributes'),
      CREATED_BY,
      ...dates('Added'),
    ],
  },
  companies: {
    label: 'Companies',
    states: COMPANY_STATUSES,
    fields: [
      core('name', 'Name'),
      core('status', 'Status', 'choice'),
      field('website', 'Website', 'text'),
      field('domains', 'Email domains', 'list'),
      field('industry', 'Industry', 'text'),
      field('owner', 'Owner', 'reference', 'ownerId', USER),
      field('parent', 'Part of', 'reference', 'parentId', { ref: 'Companies' }),
      field('address', 'Address', 'textarea', 'address', LISTED),
      description(),
    ],
    fixed: [NUMBER, SYS_ID, CREATED_BY, ...dates('Added')],
  },
  contacts: {
    label: 'Contacts',
    states: [],
    fields: [
      core('name', 'Name'),
      field('email', 'Email', 'text'),
      field('phone', 'Phone', 'text'),
      field('job_title', 'Job title', 'text', 'jobTitle'),
      field('company', 'Company', 'reference', 'companyId', { ref: 'Companies' }),
      field('account', 'Account', 'reference', 'userId', { ...USER, ...LISTED }),
      field('notes', 'Notes', 'textarea', 'notes', LISTED),
    ],
    fixed: [
      SYS_ID,
      fixed('active', 'Active', 'checkbox', 'active', LISTED),
      fixed('no_email', 'Don’t email', 'checkbox', 'noEmail', LISTED),
      fixed('no_phone', 'Don’t call', 'checkbox', 'noPhone', LISTED),
      fixed('company_tickets', 'Sees the company’s tickets', 'checkbox', 'seesCompanyTickets', LISTED),
      fixed('erased', 'Erased', 'datetime', 'erasedAt', LISTED),
      CREATED_BY,
      ...dates('Added'),
    ],
  },
  deals: {
    label: 'Deals',
    states: DEAL_STAGE_KINDS,
    fields: [
      core('title', 'Title'),
      core('company', 'Company', 'reference', 'companyId', { ref: 'Companies' }),
      core('stage', 'Stage', 'reference', 'stageId', { ref: 'Deal stages' }),
      core('owner', 'Owner', 'reference', 'ownerId', USER),
      field('contact', 'Contact', 'reference', 'contactId', { ref: 'Contacts' }),
      field('value', 'Value', 'number'),
      field('close', 'Expected close', 'date', 'expectedClose'),
      description(),
    ],
    fixed: [NUMBER, SYS_ID, fixed('lost_reason', 'Lost reason', 'textarea', 'lostReason', LISTED), fixed('closed', 'Closed', 'datetime', 'closedAt'), CREATED_BY, ...dates('Added')],
  },
  users: {
    label: 'Users',
    states: [],
    fields: [core('name', 'Name'), core('email', 'Email'), core('roles', 'Roles', 'list')],
    fixed: [
      SYS_ID,
      fixed('active', 'Active', 'checkbox'),
      fixed('availability', 'Availability', 'choice', 'availability', LISTED),
      fixed('email_verified', 'Email confirmed', 'checkbox', 'emailVerified'),
      fixed('password_change', 'Must change password', 'checkbox', 'passwordChangeRequired'),
      ...dates('Added', true),
    ],
  },
  groups: {
    label: 'Groups',
    states: [],
    fields: [core('name', 'Name'), description(), field('email', 'Email', 'text'), field('manager', 'Manager', 'reference', 'managerId', USER)],
    fixed: [SYS_ID, fixed('triage', 'Sorts new tickets', 'checkbox', 'triage', LISTED), ...dates('Added', true)],
  },
  categories: {
    label: 'Categories',
    states: [],
    fields: [core('name', 'Name'), description(), field('group', 'Routes to group', 'reference', 'defaultGroupId', GROUP)],
    fixed: [SYS_ID, fixed('active', 'On the ticket form', 'checkbox'), fixed('sort_order', 'Order', 'number', 'sortOrder', LISTED)],
  },
  catalog: {
    label: 'Catalog items',
    states: [],
    fields: [
      core('name', 'Name'),
      description(),
      field('category', 'Category', 'reference', 'categoryId', { ref: 'Categories' }),
      field('group', 'Fulfilled by', 'reference', 'fulfilmentGroupId', GROUP),
    ],
    fixed: [
      SYS_ID,
      fixed('active', 'Shown', 'checkbox'),
      fixed('default_priority', 'Priority of its requests', 'choice', 'defaultPriority', LISTED),
      fixed('approval', 'Needs approval', 'checkbox', 'requiresApproval'),
      fixed('questions', 'Questions', 'list', 'formFields'),
      fixed('visibility', 'Who sees it', 'choice', 'visibility', LISTED),
      ...dates('Added', true),
    ],
  },
  knowledge: {
    label: 'Knowledge articles',
    states: KB_STATUSES,
    fields: [core('title', 'Title'), core('body', 'Body', 'textarea'), field('category', 'Category', 'reference', 'categoryId', { ref: 'Categories' })],
    fixed: [
      SYS_ID,
      fixed('slug', 'Address', 'text', 'slug'),
      fixed('status', 'Status', 'choice'),
      fixed('visibility', 'Who sees it', 'choice'),
      fixed('author', 'Author', 'reference', 'authorId', USER),
      fixed('published', 'Published', 'datetime', 'publishedAt'),
      ...dates('Added'),
    ],
  },
  slas: {
    label: 'SLA definitions',
    states: [],
    fields: [core('name', 'Name'), field('description', 'Description', 'textarea')],
    fixed: [
      SYS_ID,
      fixed('active', 'Active', 'checkbox'),
      fixed('type', 'Ticket type', 'choice', 'ticketType'),
      fixed('priority', 'Priority', 'choice'),
      fixed('companies', 'For companies', 'list', 'companyIds', { ref: 'Companies', needs: 'companies' }),
      fixed('response', 'First response, in minutes', 'number', 'responseMinutes'),
      fixed('resolution', 'Resolution, in minutes', 'number', 'resolutionMinutes'),
      fixed('schedule', 'Counted in', 'reference', 'calendarId', { ref: 'Business calendars' }),
      fixed('warn', 'Warn at, in percent', 'number', 'warnAtPercent'),
      ...dates('Added', true),
    ],
  },
};

/** A field's settings, as stored (table_fields) or as the defaults of a built-in field without a row. */
export interface FieldSettings {
  key: string;
  active: boolean;
  mandatory: boolean;
  hidden: boolean;
  states: Record<string, FieldStateRule>;
}

/** One field of a table, built in or added, as forms and lists need it. */
export interface TableField extends FieldSettings {
  label: string;
  builtIn: boolean;
  core: boolean;
  /** Added columns only. */
  type?: CustomFieldType;
  options: string[];
  help: string;
  onCreate: boolean;
  onUpdate: boolean;
  /** Built-in fields: the record's property. */
  prop?: string;
  kind: FieldKind;
  ref?: string;
  /** Kept by FlowDesk: listed here so it can be found, with nothing to set. */
  fixed: boolean;
  /** Its value is in a list row's `more`. */
  listed: boolean;
  /** Fixed fields: the table to read for its value. */
  needs?: AccessTable;
  /** Built-in choices on lists: the values. */
  choices?: readonly string[];
}

/**
 * How a field stands in a state: whether it shows and whether it must be filled.
 * A field that's off neither shows nor is checked. Mandatory beats hidden: nobody can fill
 * a field they can't see.
 */
export function effective(field: FieldSettings & { core?: boolean }, state?: string | null) {
  if (field.core) return { active: true, mandatory: true, hidden: false };
  if (!field.active) return { active: false, mandatory: false, hidden: true };
  const rule = (state && field.states[state]) || {};
  const mandatory = rule.mandatory ?? field.mandatory;
  const hidden = !mandatory && (rule.hidden ?? field.hidden);
  return { active: true, mandatory, hidden };
}

export const isBlank = (v: unknown) =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

/**
 * The labels of the fields that must be filled and aren't. `values` holds built-in fields by key
 * and added columns under `custom`; `scope` limits the built-in fields checked to the ones the
 * form in use can set (core fields are left to the record's own validation).
 */
export function missingFields(fields: TableField[], values: Record<string, unknown>, custom: Record<string, unknown>, state: string | null, scope: 'create' | 'update') {
  return fields
    .filter((f) => !f.core && (f.builtIn ? (scope === 'create' ? f.onCreate : f.onUpdate) : true))
    .filter((f) => effective(f, state).mandatory)
    .filter((f) => isBlank(f.builtIn ? values[f.key] : custom[f.key]))
    .map((f) => f.label);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Checks values for added columns and merges them over the record's current ones. Unknown keys
 * and columns that are off are refused; null clears a value. Returns the new `custom`, or the
 * first problem found.
 */
export function mergeCustom(
  fields: TableField[],
  before: Record<string, unknown>,
  input: Record<string, unknown> | undefined,
): { ok: true; custom: Record<string, unknown> } | { ok: false; error: string } {
  const custom = { ...before };
  for (const [key, value] of Object.entries(input ?? {})) {
    const f = fields.find((x) => !x.builtIn && x.key === key);
    if (!f || !f.active) return { ok: false, error: `No field "${key}" on this table` };
    if (value === null || value === '') {
      delete custom[key];
      continue;
    }
    const bad = { ok: false as const, error: `${f.label}: ${problem(f, value)}` };
    if (problem(f, value)) return bad;
    custom[key] = typeof value === 'string' ? value.trim() : value;
  }
  return { ok: true, custom };
}

function problem(f: TableField, value: unknown): string {
  switch (f.type) {
    case 'text':
      return typeof value === 'string' && value.length <= 1000 ? '' : 'text of up to 1,000 characters';
    case 'textarea':
      return typeof value === 'string' && value.length <= 10_000 ? '' : 'text of up to 10,000 characters';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? '' : 'a number';
    case 'date':
      return typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(value)) ? '' : 'a date (YYYY-MM-DD)';
    case 'checkbox':
      return typeof value === 'boolean' ? '' : 'yes or no';
    case 'choice':
      return typeof value === 'string' && f.options.includes(value) ? '' : `one of ${f.options.join(', ')}`;
    default:
      return 'unknown type';
  }
}

/** A key for an added column, from its label: u_ keeps it apart from built-in names. */
export function keyFor(label: string) {
  const words = label
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  return `u_${words || 'field'}`;
}
