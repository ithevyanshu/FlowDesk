import type { AccessTable, AclCondition, AclOperation, Role } from '../database/schema.js';

export interface RuleSpec {
  table: AccessTable;
  operation: AclOperation;
  field?: string | null;
  roles: Role[];
  condition?: AclCondition;
  description: string;
  locked?: boolean;
}

/** The fields a rule can narrow, per table, and the operations each makes sense for. */
export const ACL_FIELDS: Partial<Record<AccessTable, { field: string; label: string; operations: AclOperation[] }[]>> = {
  incidents: ticketFields('incident'),
  requests: ticketFields('request'),
  users: [{ field: 'roles', label: 'Roles', operations: ['write'] }],
};

/** Switching off a rule about one of these must not open it to whoever has the record: the requester has the ticket. */
export const CLOSED_FIELDS: Partial<Record<AccessTable, string[]>> = {
  incidents: ['work_notes', 'requester'],
  requests: ['work_notes', 'requester'],
  users: ['roles'],
};

function ticketFields(kind: string) {
  return [
    { field: 'priority', label: 'Priority', operations: ['write'] as AclOperation[] },
    { field: 'category', label: 'Category', operations: ['write'] as AclOperation[] },
    { field: 'group', label: 'Assignment group', operations: ['write'] as AclOperation[] },
    { field: 'assignee', label: 'Assigned to', operations: ['write'] as AclOperation[] },
    { field: 'work_notes', label: 'Work notes', operations: ['read', 'write'] as AclOperation[] },
    { field: 'requester', label: `Raise the ${kind} for someone else`, operations: ['create'] as AclOperation[] },
  ];
}

const TICKET_CONDITIONS: AclCondition[] = ['all', 'requested_by_me', 'my_groups', 'assigned_to_me', 'awaiting_my_approval'];
/** The tables whose records belong to someone, and the conditions their rules can take: only on reading and changing. */
export const TABLE_CONDITIONS: Partial<Record<AccessTable, AclCondition[]>> = {
  incidents: TICKET_CONDITIONS,
  requests: TICKET_CONDITIONS,
  deals: ['all', 'owned_by_me'],
  quotes: ['all', 'owned_by_me'],
  invoices: ['all', 'owned_by_me'],
};

const STAFF: Role[] = ['agent', 'manager', 'admin'];
/** Problems, changes and assets take a role of their own: agents work tickets. */
const LEADS: Role[] = ['manager', 'admin'];

const ticketRules = (table: 'incidents' | 'requests', noun: string): RuleSpec[] => [
  { table, operation: 'read', roles: ['requester'], condition: 'requested_by_me', description: `Requesters see the ${noun} raised by or for them.` },
  { table, operation: 'read', roles: ['approver'], condition: 'awaiting_my_approval', description: `Approvers see the ${noun} in their approval chain.` },
  { table, operation: 'read', roles: STAFF, description: `The desk sees every ${noun.replace(/s$/, '')}.` },
  { table, operation: 'create', roles: ['requester', ...STAFF], description: `Raise ${noun}.` },
  { table, operation: 'write', roles: ['requester'], condition: 'requested_by_me', description: `Requesters reply on their own ${noun}, and close or reopen them.` },
  { table, operation: 'write', roles: STAFF, description: `The desk works every ${noun.replace(/s$/, '')}.` },
  ...(['priority', 'category', 'group', 'assignee'] as const).map(
    (field): RuleSpec => ({ table, operation: 'write', field, roles: STAFF, description: `Only the desk changes ${FIELD_NOUN[field]} after a ticket is raised.` }),
  ),
  { table, operation: 'read', field: 'work_notes', roles: STAFF, description: 'Work notes are the desk’s own.' },
  { table, operation: 'write', field: 'work_notes', roles: STAFF, description: 'Only the desk adds work notes.' },
  { table, operation: 'create', field: 'requester', roles: STAFF, description: 'The desk logs tickets for someone else, e.g. from a phone call.' },
];

const FIELD_NOUN = { priority: 'the priority', category: 'the category', group: 'the assignment group', assignee: 'who it is assigned to' };

/** What a fresh install starts with: the same access FlowDesk always gave each role. */
export const DEFAULT_RULES: RuleSpec[] = [
  ...ticketRules('incidents', 'incidents'),
  ...ticketRules('requests', 'service requests'),

  { table: 'subtasks', operation: 'read', roles: STAFF, description: 'The desk sees every subtask.' },
  { table: 'subtasks', operation: 'create', roles: STAFF, description: 'The desk splits incidents and requests into subtasks.' },
  { table: 'subtasks', operation: 'write', roles: STAFF, description: 'The desk works every subtask.' },

  { table: 'problems', operation: 'read', roles: LEADS, description: 'Managers see every problem.' },
  { table: 'problems', operation: 'create', roles: LEADS, description: 'Managers raise problems behind incidents.' },
  { table: 'problems', operation: 'write', roles: LEADS, description: 'Managers work problems and link incidents to them.' },

  { table: 'changes', operation: 'read', roles: LEADS, description: 'Managers see every change and the change calendar.' },
  { table: 'changes', operation: 'create', roles: LEADS, description: 'Managers raise changes.' },
  { table: 'changes', operation: 'write', roles: LEADS, description: 'Managers plan and carry out changes. Their boards approve them.' },

  { table: 'assets', operation: 'read', roles: LEADS, description: 'Managers see every asset and what depends on it.' },
  { table: 'assets', operation: 'create', roles: LEADS, description: 'Managers add assets.' },
  { table: 'assets', operation: 'write', roles: LEADS, description: 'Managers keep assets and their relationships up to date.' },

  { table: 'companies', operation: 'read', roles: STAFF, description: 'The desk sees every company, once the CRM is on.' },
  { table: 'companies', operation: 'create', roles: STAFF, description: 'The desk adds companies.' },
  { table: 'companies', operation: 'write', roles: STAFF, description: 'The desk keeps companies up to date.' },
  { table: 'contacts', operation: 'read', roles: STAFF, description: 'The desk sees every contact, once the CRM is on.' },
  { table: 'contacts', operation: 'create', roles: STAFF, description: 'The desk adds contacts.' },
  { table: 'contacts', operation: 'write', roles: STAFF, description: 'The desk keeps contacts up to date. Only admins erase one.' },
  { table: 'companies', operation: 'read', roles: ['sales'], description: 'Sales people see every company, once the CRM is on.' },
  { table: 'companies', operation: 'create', roles: ['sales'], description: 'Sales people add companies.' },
  { table: 'companies', operation: 'write', roles: ['sales'], description: 'Sales people keep companies up to date.' },
  { table: 'contacts', operation: 'read', roles: ['sales'], description: 'Sales people see every contact, once the CRM is on.' },
  { table: 'contacts', operation: 'create', roles: ['sales'], description: 'Sales people add contacts.' },
  { table: 'contacts', operation: 'write', roles: ['sales'], description: 'Sales people keep contacts up to date.' },

  { table: 'deals', operation: 'read', roles: ['sales'], condition: 'owned_by_me', description: 'Sales people see the deals they own.' },
  { table: 'deals', operation: 'read', roles: ['manager', 'admin'], description: 'Managers see every deal, once the CRM is on.' },
  { table: 'deals', operation: 'create', roles: ['sales', 'manager', 'admin'], description: 'Sales people and managers add deals.' },
  { table: 'deals', operation: 'write', roles: ['sales'], condition: 'owned_by_me', description: 'Sales people work the deals they own.' },
  { table: 'deals', operation: 'write', roles: ['manager', 'admin'], description: 'Managers change any deal, and who owns it.' },

  { table: 'users', operation: 'read', roles: ['admin'], description: 'Admins see everyone.', locked: true },
  { table: 'users', operation: 'create', roles: ['admin'], description: 'Admins add people.', locked: true },
  { table: 'users', operation: 'write', roles: ['admin'], description: 'Admins change people, reset passwords and deactivate accounts.', locked: true },
  { table: 'users', operation: 'write', field: 'roles', roles: ['admin'], description: 'Admins give and take roles.', locked: true },
  { table: 'users', operation: 'read', roles: ['agent', 'manager'], description: 'The desk sees the directory, to assign tickets and pick approvers.' },

  { table: 'groups', operation: 'read', roles: STAFF, description: 'The desk sees groups and their members.' },
  { table: 'groups', operation: 'create', roles: ['admin'], description: 'Admins add groups.' },
  { table: 'groups', operation: 'write', roles: ['admin'], description: 'Admins change groups and who is in them.' },

  { table: 'categories', operation: 'read', roles: [], description: 'Everyone: the ticket forms need categories.', locked: true },
  { table: 'categories', operation: 'create', roles: ['admin'], description: 'Admins add categories.' },
  { table: 'categories', operation: 'write', roles: ['admin'], description: 'Admins change categories and their routing.' },

  { table: 'catalog', operation: 'read', roles: [], description: 'Everyone: the request form needs the catalog.', locked: true },
  { table: 'catalog', operation: 'create', roles: ['admin'], description: 'Admins add catalog items.' },
  { table: 'catalog', operation: 'write', roles: ['admin'], description: 'Admins change items, their forms and approvers.' },

  { table: 'knowledge', operation: 'read', roles: ['requester', 'approver', ...STAFF], description: 'Everyone reads published articles.' },
  { table: 'knowledge', operation: 'create', roles: STAFF, description: 'The desk writes articles.' },
  { table: 'knowledge', operation: 'write', roles: STAFF, description: 'The desk edits, publishes and archives articles, and sees drafts.' },

  { table: 'reports', operation: 'read', roles: STAFF, description: 'Reports count every ticket, so only the desk sees them.' },

  { table: 'slas', operation: 'read', roles: STAFF, description: 'The desk sees SLA definitions and every ticket’s SLA clocks.' },
  { table: 'slas', operation: 'create', roles: ['admin'], description: 'Admins add SLA definitions.' },
  { table: 'slas', operation: 'write', roles: ['admin'], description: 'Admins change SLA definitions.' },

  { table: 'services', operation: 'read', roles: ['requester', 'approver', ...STAFF], description: 'Everyone sees the status page.' },
  { table: 'services', operation: 'create', roles: ['admin'], description: 'Admins add services to the status page.' },
  { table: 'services', operation: 'write', roles: ['admin'], description: 'Admins change services.' },
  { table: 'status_notices', operation: 'read', roles: ['requester', 'approver', ...STAFF], description: 'Everyone reads status notices.' },
  { table: 'status_notices', operation: 'create', roles: STAFF, description: 'The desk posts status notices.' },
  { table: 'status_notices', operation: 'write', roles: STAFF, description: 'The desk updates and resolves status notices.' },
];

/**
 * What each module role opens. Rules of their own rather than names added to the others', so an admin
 * can switch one off, and so migration 0045 could add them without touching a rule somebody changed.
 */
const each = (roles: Role[], tables: AccessTable[], operations: AclOperation[], description: string): RuleSpec[] =>
  tables.flatMap((table) => operations.map((operation) => ({ table, operation, roles, description })));
const RW: AclOperation[] = ['read', 'create', 'write'];
const ALL_MODULE_ROLES: Role[] = ['viewer', 'problem_manager', 'change_manager', 'asset_manager', 'knowledge_editor', 'desk_setup', 'people_admin'];

export const MODULE_RULES: RuleSpec[] = [
  // The help articles and the status page are everyone's; knowledge editors and desk setup get more of them below.
  ...each(ALL_MODULE_ROLES, ['knowledge', 'services', 'status_notices'], ['read'], 'People with a module role read help articles and the status page, like everyone else.'),

  ...each(
    ['viewer'],
    ['incidents', 'requests', 'subtasks', 'problems', 'changes', 'assets', 'companies', 'contacts', 'users', 'groups', 'reports', 'slas'],
    ['read'],
    'Viewers read every desk module and change nothing.',
  ),
  ...(['incidents', 'requests'] as const).map((table): RuleSpec => ({ table, operation: 'read', field: 'work_notes', roles: ['viewer', 'problem_manager'], description: 'Viewers and problem managers read work notes.' })),

  ...each(['problem_manager'], ['problems'], RW, 'Problem managers work every problem.'),
  ...each(['problem_manager'], ['incidents'], ['read'], 'Problem managers read incidents, to find and link those behind a problem.'),
  ...each(['change_manager'], ['changes'], RW, 'Change managers plan and carry out changes, and set up how they run.'),
  ...each(['asset_manager'], ['assets'], RW, 'Asset managers keep assets and their classes.'),
  ...each(['problem_manager', 'change_manager', 'asset_manager'], ['users', 'groups'], ['read'], 'They choose who a record belongs to.'),
  ...each(['change_manager'], ['assets'], ['read'], 'Change managers see the assets a change is about.'),
  ...each(['knowledge_editor'], ['knowledge'], ['create', 'write'], 'Knowledge editors write, publish and archive articles.'),

  ...each(['desk_setup'], ['categories', 'catalog', 'groups', 'slas', 'services', 'status_notices'], ['create', 'write'], 'Desk setup keeps the catalog, categories, groups, SLAs and status page.'),
  ...each(['desk_setup'], ['groups', 'slas', 'users'], ['read'], 'Desk setup sees the groups, SLAs and people it sets up.'),

  ...each(['people_admin'], ['users'], RW, 'People admins add and change people, except admins and HR (fixed in FlowDesk).'),
  { table: 'users', operation: 'write', field: 'roles', roles: ['people_admin'], description: 'People admins give roles, except Admin and HR (fixed in FlowDesk).' },
  ...each(['people_admin'], ['groups'], ['read'], 'People admins see who is in which group.'),

  ...each(['sales_manager'], ['companies', 'contacts', 'deals'], RW, 'Sales managers work every deal, and its company and contacts, once the CRM is on.'),
];

/** Quotes and invoices, added to workspaces already here by migration 0052. */
export const BILLING_RULES: RuleSpec[] = [
  { table: 'quotes', operation: 'read', roles: ['sales'], condition: 'owned_by_me', description: 'Sales people see the quotes they own.' },
  { table: 'quotes', operation: 'write', roles: ['sales'], condition: 'owned_by_me', description: 'Sales people change and send the quotes they own.' },
  { table: 'quotes', operation: 'create', roles: ['sales'], description: 'Sales people make quotes.' },
  { table: 'invoices', operation: 'read', roles: ['sales'], condition: 'owned_by_me', description: 'Sales people see the invoices for their own deals.' },
  ...each(['sales_manager', 'manager', 'admin'], ['quotes', 'invoices'], RW, 'Managers make quotes and invoices, issue them and record payments, once the CRM is on.'),
];
DEFAULT_RULES.push(...MODULE_RULES, ...BILLING_RULES);

/** The rules a new workspace starts with: the same access each role always had. */
export const defaultRules = (orgId: string) => DEFAULT_RULES.map((spec) => ({ orgId, ...toRow(spec) }));

const toRow = (spec: RuleSpec) => ({
  table: spec.table,
  operation: spec.operation,
  field: spec.field ?? null,
  roles: spec.roles,
  condition: spec.condition ?? 'all',
  description: spec.description,
  locked: spec.locked ?? false,
});
