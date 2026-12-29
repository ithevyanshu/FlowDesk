// The fields each table has, and the rules that decide whether a field shows and must be filled.
// Pure: no I/O, so the web app's copy of these rules can be checked against the tests.
import { ASSET_STATUSES, CHANGE_STATUSES, COMPANY_STATUSES, DEAL_STAGE_KINDS, KB_STATUSES, PROBLEM_STATUSES, SUBTASK_STATUSES, TICKET_STATUSES, type AccessTable, type CustomFieldType, type FieldStateRule } from '../database/schema.js';

/** The tables admins can shape: every table of records. */
export const CUSTOM_TABLES = ['incidents', 'requests', 'subtasks', 'problems', 'changes', 'assets', 'companies', 'contacts', 'deals', 'users', 'groups', 'categories', 'catalog', 'knowledge', 'slas'] as const satisfies readonly AccessTable[];
export type CustomTable = (typeof CUSTOM_TABLES)[number];

export interface BuiltInField {
  key: string;
  label: string;
  /** The record's property that holds the value. */
  prop: string;
  /** Always shown and always filled: the record can't exist without it. Its settings can't change. */
  core?: boolean;
  /** On the form that creates a record. */
  onCreate: boolean;
  /** Can be changed once the record exists, so a rule can ask for it then. */
  onUpdate: boolean;
}

const core = (key: string, label: string, prop = key): BuiltInField => ({ key, label, prop, core: true, onCreate: true, onUpdate: true });
const field = (key: string, label: string, prop: string, onCreate = true, onUpdate = true): BuiltInField => ({ key, label, prop, onCreate, onUpdate });

const ticketFields: BuiltInField[] = [
  core('title', 'Title'),
  field('description', 'Description', 'description', true, false),
  core('priority', 'Priority'),
  field('category', 'Category', 'categoryId'),
  field('group', 'Assignment group', 'assignedGroupId', false),
  field('assignee', 'Assigned to', 'assigneeId', false),
];

export const TABLES: Record<CustomTable, { label: string; states: readonly string[]; fields: BuiltInField[] }> = {
  incidents: { label: 'Incidents', states: TICKET_STATUSES.filter((s) => s !== 'pending_approval'), fields: ticketFields },
  requests: { label: 'Service requests', states: TICKET_STATUSES, fields: ticketFields },
  subtasks: {
    label: 'Subtasks',
    states: SUBTASK_STATUSES,
    fields: [
      core('title', 'Title'),
      field('description', 'Description', 'description'),
      core('priority', 'Priority'),
      core('group', 'Assignment group', 'assignedGroupId'),
      field('assignee', 'Assigned to', 'assigneeId'),
    ],
  },
  problems: {
    label: 'Problems',
    states: PROBLEM_STATUSES,
    fields: [
      core('title', 'Title'),
      field('description', 'Description', 'description'),
      core('priority', 'Priority'),
      field('group', 'Assignment group', 'assignedGroupId'),
      field('assignee', 'Assigned to', 'assigneeId'),
      field('root_cause', 'Root cause', 'rootCause', false),
      field('workaround', 'Workaround', 'workaround', false),
    ],
  },
  changes: {
    label: 'Changes',
    states: CHANGE_STATUSES,
    fields: [
      core('title', 'Title'),
      core('type', 'Type'),
      core('risk', 'Risk'),
      core('impact', 'Impact'),
      field('description', 'Description', 'description'),
      field('services', 'Affected services', 'services'),
      field('planned_start', 'Planned start', 'plannedStart'),
      field('planned_end', 'Planned end', 'plannedEnd'),
      field('implementation_plan', 'Implementation plan', 'implementationPlan'),
      field('backout_plan', 'Backout plan', 'backoutPlan'),
      field('test_plan', 'Test plan', 'testPlan'),
      field('group', 'Assignment group', 'assignedGroupId'),
      field('assignee', 'Assigned to', 'assigneeId'),
    ],
  },
  assets: {
    label: 'Assets',
    states: ASSET_STATUSES,
    fields: [
      core('tag', 'Asset tag'),
      core('name', 'Name'),
      core('class', 'Class'),
      field('serial', 'Serial number', 'serial'),
      field('owner', 'Owner', 'ownerId'),
      field('support_group', 'Support group', 'supportGroupId'),
      field('location', 'Location', 'location'),
      field('description', 'Description', 'description'),
    ],
  },
  companies: {
    label: 'Companies',
    states: COMPANY_STATUSES,
    fields: [
      core('name', 'Name'),
      core('status', 'Status'),
      field('website', 'Website', 'website'),
      field('domains', 'Email domains', 'domains'),
      field('industry', 'Industry', 'industry'),
      field('owner', 'Owner', 'ownerId'),
      field('parent', 'Part of', 'parentId'),
      field('address', 'Address', 'address'),
      field('description', 'Description', 'description'),
    ],
  },
  contacts: {
    label: 'Contacts',
    states: [],
    fields: [
      core('name', 'Name'),
      field('email', 'Email', 'email'),
      field('phone', 'Phone', 'phone'),
      field('job_title', 'Job title', 'jobTitle'),
      field('company', 'Company', 'companyId'),
      field('account', 'Account', 'userId'),
      field('notes', 'Notes', 'notes'),
    ],
  },
  deals: {
    label: 'Deals',
    states: DEAL_STAGE_KINDS,
    fields: [
      core('title', 'Title'),
      core('company', 'Company', 'companyId'),
      core('stage', 'Stage', 'stageId'),
      core('owner', 'Owner', 'ownerId'),
      field('contact', 'Contact', 'contactId'),
      field('value', 'Value', 'value'),
      field('close', 'Expected close', 'expectedClose'),
      field('description', 'Description', 'description'),
    ],
  },
  users: { label: 'Users', states: [], fields: [core('name', 'Name'), core('email', 'Email'), core('roles', 'Roles')] },
  groups: {
    label: 'Groups',
    states: [],
    fields: [core('name', 'Name'), field('description', 'Description', 'description'), field('email', 'Email', 'email'), field('manager', 'Manager', 'managerId')],
  },
  categories: {
    label: 'Categories',
    states: [],
    fields: [core('name', 'Name'), field('description', 'Description', 'description'), field('group', 'Routes to group', 'defaultGroupId')],
  },
  catalog: {
    label: 'Catalog items',
    states: [],
    fields: [
      core('name', 'Name'),
      field('description', 'Description', 'description'),
      field('category', 'Category', 'categoryId'),
      field('group', 'Fulfilled by', 'fulfilmentGroupId'),
    ],
  },
  knowledge: { label: 'Knowledge articles', states: KB_STATUSES, fields: [core('title', 'Title'), core('body', 'Body'), field('category', 'Category', 'categoryId')] },
  slas: { label: 'SLA definitions', states: [], fields: [core('name', 'Name'), field('description', 'Description', 'description')] },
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
