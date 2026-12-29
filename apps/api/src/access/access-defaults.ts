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
};

const STAFF: Role[] = ['agent', 'manager', 'admin'];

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

  { table: 'problems', operation: 'read', roles: STAFF, description: 'The desk sees every problem.' },
  { table: 'problems', operation: 'create', roles: STAFF, description: 'The desk raises problems behind incidents.' },
  { table: 'problems', operation: 'write', roles: STAFF, description: 'The desk works problems and links incidents to them.' },

  { table: 'changes', operation: 'read', roles: STAFF, description: 'The desk sees every change and the change calendar.' },
  { table: 'changes', operation: 'create', roles: STAFF, description: 'The desk raises changes.' },
  { table: 'changes', operation: 'write', roles: STAFF, description: 'The desk plans and carries out changes. Their boards approve them.' },

  { table: 'assets', operation: 'read', roles: STAFF, description: 'The desk sees every asset and what depends on it.' },
  { table: 'assets', operation: 'create', roles: STAFF, description: 'The desk adds assets.' },
  { table: 'assets', operation: 'write', roles: STAFF, description: 'The desk keeps assets and their relationships up to date.' },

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
