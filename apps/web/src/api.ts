export type Role =
  | 'requester'
  | 'agent'
  | 'approver'
  | 'manager'
  | 'admin'
  | 'list_editor'
  | 'sales'
  | 'customer'
  | 'hr'
  | 'viewer'
  | 'problem_manager'
  | 'change_manager'
  | 'asset_manager'
  | 'knowledge_editor'
  | 'desk_setup'
  | 'people_admin'
  | 'sales_manager'
/** The roles admins give people here. Customer comes with portal access, on a contact's page, and HR from someone in HR. */
export const ROLE_GROUPS: { name: string; roles: Role[] }[] = [
  { name: 'Main roles', roles: ['requester', 'agent', 'approver', 'manager', 'admin', 'list_editor', 'sales', 'sales_manager'] },
  { name: 'One part of the desk', roles: ['viewer', 'problem_manager', 'change_manager', 'asset_manager', 'knowledge_editor', 'desk_setup', 'people_admin'] },
]
export const ROLES: Role[] = ROLE_GROUPS.flatMap((g) => g.roles)
export const ROLE_LABEL: Record<Role, string> = {
  requester: 'Requester',
  agent: 'Agent',
  approver: 'Approver',
  manager: 'Manager',
  admin: 'Admin',
  list_editor: 'List editor',
  sales: 'Sales',
  customer: 'Customer',
  hr: 'HR',
  viewer: 'Viewer',
  problem_manager: 'Problem manager',
  change_manager: 'Change manager',
  asset_manager: 'Asset manager',
  knowledge_editor: 'Knowledge editor',
  desk_setup: 'Desk setup',
  people_admin: 'People admin',
  sales_manager: 'Sales manager',
}
export const ROLE_NOTE: Record<Role, string> = {
  requester: 'Raises and follows their own tickets',
  agent: 'Works tickets, and writes help articles. Problems, changes and assets take a role below',
  approver: 'Decides catalog requests',
  manager: 'Works every desk module, and gets SLA escalations',
  admin: 'Manages people and setup',
  list_editor: 'Chooses the columns everyone sees on lists',
  sales: 'Works their own deals, with companies and contacts, once the CRM is on. No tickets',
  customer: 'Signs in to the customer portal, and nothing else',
  hr: 'Opens every employee record. Given by HR, not by admins',
  viewer: 'Reads every desk module and report, but not deals, and changes nothing',
  problem_manager: 'Works problems, and reads the incidents behind them',
  change_manager: 'Works changes, and sets up boards, templates and blackout windows',
  asset_manager: 'Keeps assets and asset classes',
  knowledge_editor: 'Writes, publishes and archives help articles',
  desk_setup: 'Sets up the catalog, categories, groups, SLAs and status page',
  people_admin: 'Adds people, gives everyday roles, and sends password links. Not for admins, HR or anyone with a wider role',
  sales_manager: 'Works everyone’s deals, and sets up the deal stages, once the CRM is on',
}

export interface User {
  id: string
  email: string
  name: string
  emailVerified: boolean
  roles: Role[]
  /** An admin chose the password: the app asks for a new one before anything else. */
  passwordChangeRequired?: boolean
  /** The workspace asks for a second step, and this account has none yet: the same, for setting it up. */
  twoStepRequired?: boolean
  availability?: Availability
  /** What this person's roles let them do with each table, by the access rules (from /me). */
  access?: Partial<Record<AccessTable, Record<AclOperation, boolean>>>
  /** The workspace keeps employee records: this person has the directory, and their own record. */
  hrEnabled?: boolean
  /** Whether they have an employee record, and whether HR's records of others are theirs to work with: a team, or everyone's for HR. From /hr/me. */
  hrRecord?: boolean
  hrTeam?: boolean
  /** For a customer: whether they see everyone's tickets at their company. */
  companyTickets?: boolean
}

/** Who sees an article, catalog item, service or notice: people here, or customers in their portal as well. */
export type Visibility = 'internal' | 'customers'

export type Availability = 'available' | 'busy' | 'away' | 'offline'
export const AVAILABILITY_LABEL: Record<Availability, string> = { available: 'Available', busy: 'Busy', away: 'Away', offline: 'Offline' }
export const AVAILABILITY_NOTE: Record<Availability, string> = {
  available: 'Taking new work',
  busy: 'Working, but not taking new tickets',
  away: 'Back soon',
  offline: 'Not working today',
}

export type AccessTable =
  | 'incidents'
  | 'requests'
  | 'subtasks'
  | 'problems'
  | 'changes'
  | 'assets'
  | 'companies'
  | 'contacts'
  | 'deals'
  | 'quotes'
  | 'invoices'
  | 'users'
  | 'groups'
  | 'categories'
  | 'catalog'
  | 'knowledge'
  | 'reports'
  | 'slas'
  | 'services'
  | 'status_notices'
export const ACCESS_TABLES: AccessTable[] = ['incidents', 'requests', 'subtasks', 'problems', 'changes', 'assets', 'companies', 'contacts', 'deals', 'quotes', 'invoices', 'users', 'groups', 'categories', 'catalog', 'knowledge', 'reports', 'slas', 'services', 'status_notices']
export const ACCESS_TABLE_LABEL: Record<AccessTable, string> = {
  incidents: 'Incidents',
  requests: 'Service requests',
  subtasks: 'Subtasks',
  problems: 'Problems',
  changes: 'Changes',
  assets: 'Assets',
  companies: 'Companies',
  contacts: 'Contacts',
  deals: 'Deals',
  quotes: 'Quotes',
  invoices: 'Invoices',
  users: 'Users',
  groups: 'Groups',
  categories: 'Categories',
  catalog: 'Service catalog',
  knowledge: 'Knowledge base',
  reports: 'Reports and dashboard',
  slas: 'SLAs',
  services: 'Services (status page)',
  status_notices: 'Status notices',
}
/**
 * Whether some access rule lets this person do this with the table. For tickets and deals a rule may
 * hold for some records only (their own, their groups'): the API decides per record.
 */
export const can = (user: User, table: AccessTable, operation: AclOperation) => !!user.access?.[table]?.[operation]

export type AclOperation = 'read' | 'create' | 'write'
export const ACL_OPERATIONS: AclOperation[] = ['read', 'create', 'write']
export const OPERATION_LABEL: Record<AclOperation, string> = { read: 'Read', create: 'Create', write: 'Write' }
export type AclCondition = 'all' | 'requested_by_me' | 'my_groups' | 'assigned_to_me' | 'awaiting_my_approval' | 'owned_by_me'
export const CONDITION_LABEL: Record<AclCondition, string> = {
  all: 'Every record',
  requested_by_me: 'Raised by or for them',
  my_groups: 'Assigned to one of their groups',
  assigned_to_me: 'Assigned to them',
  awaiting_my_approval: 'In their approval chain',
  owned_by_me: 'Owned by them',
}
export interface AclRule {
  id: string
  table: AccessTable
  operation: AclOperation
  field: string | null
  roles: Role[]
  condition: AclCondition
  description: string
  active: boolean
  locked: boolean
  createdAt: string
  updatedAt: string
}
export interface AclFieldInfo {
  field: string
  label: string
  operations: AclOperation[]
}
export interface AclRuleList {
  rules: AclRule[]
  fields: Partial<Record<AccessTable, AclFieldInfo[]>>
  /** Fields only admins may use until a rule lets others in. */
  closed: Partial<Record<AccessTable, string[]>>
  /** The conditions a rule can take, for the tables whose records belong to someone. */
  conditions: Partial<Record<AccessTable, AclCondition[]>>
  /** The tables this workspace uses. */
  tables: AccessTable[]
}

export class ApiError extends Error {
  readonly status: number
  /** The whole error body, for answers that carry more than a message. */
  readonly data: Record<string, unknown>

  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.data = data
  }
}

/** Calls the API. A FormData body goes as multipart (the browser sets its boundary); anything else as JSON. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const form = init.body instanceof FormData
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: init.body === undefined || form ? undefined : { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : form ? (init.body as FormData) : JSON.stringify(init.body),
    credentials: 'same-origin',
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    const message = Array.isArray(data.message) ? data.message.join('; ') : (data.message ?? res.statusText)
    // The workspace started asking for something while the app was open: a fresh start shows its page.
    if (data.errorCode === 'two_step_required' || data.errorCode === 'password_change_required') window.location.reload()
    throw new ApiError(res.status, message, data)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

export type TicketType = 'incident' | 'service_request'
export type TicketStatus =
  | 'new'
  | 'pending_approval'
  | 'assigned'
  | 'in_progress'
  | 'on_hold'
  | 'resolved'
  | 'closed'
  | 'rejected'
export type Priority = 'P1' | 'P2' | 'P3' | 'P4'

export interface TicketListItem {
  id: string
  number: string
  type: TicketType
  status: TicketStatus
  priority: Priority
  title: string
  requesterName: string
  assigneeName: string | null
  groupName: string | null
  categoryName: string | null
  /** The customer it's for, for people who may see companies and contacts. */
  companyName?: string | null
  contactName?: string | null
  createdAt: string
  updatedAt: string
  /** The resolution clock; null when none runs (awaiting approval, or no SLA policy). */
  sla: { dueAt: string; state: SlaState } | null
  /** Values of the columns admins added, by key. */
  custom?: Record<string, unknown>
  /** The status changes this person may make now; a note is asked for where `requires` says. */
  moves?: { to: TicketStatus; requires?: 'reason' | 'resolution' | 'comment' }[]
}

export type SlaState = 'on_track' | 'at_risk' | 'breached' | 'paused' | 'met'
export interface Sla {
  id: string
  kind: 'response' | 'resolution'
  definition: { id: string; name: string }
  breachedAt: string | null
  state: SlaState
  targetMinutes: number
  /** Counted in working hours (Mon–Fri 9–18 IST) rather than around the clock. */
  businessHours: boolean
  startedAt: string
  dueAt: string
  pausedAt: string | null
  stoppedAt: string | null
  /** Working minutes to go; negative once overdue, null once stopped. */
  minutesLeft: number | null
}
export const SLA_STATES: SlaState[] = ['on_track', 'at_risk', 'breached', 'paused', 'met']
export const SLA_KIND_LABEL: Record<Sla['kind'], string> = { response: 'First response', resolution: 'Resolution' }

/** The targets for a priority and ticket type. Tickets keep the targets they started with. */
export interface SlaDefinition {
  id: string
  name: string
  description: string
  /** Null: both incidents and service requests. */
  ticketType: TicketType | null
  priority: Priority
  responseMinutes: number
  resolutionMinutes: number
  /** Null: around the clock. */
  calendarId: string | null
  calendarName: string | null
  warnAtPercent: number
  active: boolean
  createdAt: string
  updatedAt: string
  /** Clocks still running on it (list only). */
  running?: number
  /** Values of the columns admins added, by key. */
  custom?: Record<string, unknown>
  /** How many companies it's only for; 0 means everyone. Which ones, for people who may see companies. */
  forCompanies: number
  companies: { id: string; number: string; name: string }[]
}

/** One clock on one ticket, for the list of every ticket's SLAs. */
export interface TicketSla {
  id: string
  kind: Sla['kind']
  definition: { id: string; name: string }
  ticket: { id: string; number: string; title: string; type: TicketType; priority: Priority; status: TicketStatus }
  targetMinutes: number
  businessHours: boolean
  startedAt: string
  dueAt: string
  pausedAt: string | null
  stoppedAt: string | null
  breachedAt: string | null
  state: SlaState
  minutesLeft: number | null
}

export const SLA_LABEL: Record<SlaState, string> = {
  on_track: 'On track',
  at_risk: 'At risk',
  breached: 'Breached',
  paused: 'Paused',
  met: 'Met',
}

/** 95 -> '1h 35m'. Working time stays in hours: a working day isn't 24 of them. */
export function formatMinutes(minutes: number) {
  const m = Math.round(Math.abs(minutes))
  const h = Math.floor(m / 60)
  return h ? (m % 60 ? `${h}h ${m % 60}m` : `${h}h`) : `${m}m`
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

interface Ref {
  id: string
  name: string
}

export interface Ticket {
  id: string
  number: string
  type: TicketType
  status: TicketStatus
  priority: Priority
  title: string
  description: string
  formData: Record<string, unknown> | null
  onHoldReason: string | null
  resolutionNote: string | null
  rejectionReason: string | null
  firstRespondedAt: string | null
  resolvedAt: string | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
  requester: Ref & { email: string }
  createdBy: Ref
  assignee: Ref | null
  group: Ref | null
  category: Ref | null
  catalogItem: (Ref & { formFields: CatalogField[] }) | null
  allowedTransitions: { to: TicketStatus; requires?: NoteKind }[]
  /** They raised it, and it isn't resolved yet: they may call it off. */
  canCancel: boolean
  canEdit: boolean
  /** Which fields the access rules let this person change now; custom: the columns admins added. */
  editable: Record<'priority' | 'category' | 'group' | 'assignee' | 'company' | 'contact' | 'custom', boolean>
  /** The customer it's for, for people who may see companies and contacts. */
  company: (Ref & { number: string }) | null
  contact: Ref | null
  canComment: boolean
  canAddWorkNote: boolean
  slas: Sla[]
  custom: Record<string, unknown>
  /** Subtasks still open: resolving waits for them. */
  openSubtasks: string[]
  /** Resolving waits for someone to log time: the workspace asks for it. */
  needsTime: boolean
  canAddSubtask: boolean
  /** Its parent ticket, if it has one this person may see. */
  parent: LinkedTicket | null
  /** Its child tickets this person may see. */
  children: LinkedTicket[]
  /** Child tickets still open (numbers only): resolving waits for them. */
  openChildren: string[]
  /** Whether this person may set or remove its parent and children. */
  canLink: boolean
  /** The ticket this one was closed as a duplicate of, and the duplicates merged into it. */
  mergedInto: { id: string; number: string; title: string } | null
  merged: { id: string; number: string; title: string }[]
  /** Whether this person may merge it into another, and say who else it affects. */
  canMerge: boolean
  /** People it affects besides its requester: only the desk is told who. */
  affected: (Ref & { email: string })[]
  affectsMe: boolean
  /** The problem behind this incident, for people who may see problems. */
  problem: { id: string; number: string; title: string; status: string; workaround: string } | null
}

/** A parent or child ticket, as the other ticket's page lists it. */
export interface LinkedTicket {
  id: string
  number: string
  title: string
  type: TicketType
  status: TicketStatus
  priority: Priority
}

export type SubtaskStatus = 'open' | 'in_progress' | 'on_hold' | 'complete' | 'cancelled'
export const SUBTASK_STATUSES: SubtaskStatus[] = ['open', 'in_progress', 'on_hold', 'complete', 'cancelled']
export const SUBTASK_STATUS_LABEL: Record<SubtaskStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  on_hold: 'On hold',
  complete: 'Complete',
  cancelled: 'Cancelled',
}
export type SubtaskNote = 'reason' | 'note'

/** A piece of an incident or request, handed to a group. */
export interface SubtaskListItem {
  id: string
  number: string
  status: SubtaskStatus
  priority: Priority
  title: string
  createdAt: string
  updatedAt: string
  closedAt: string | null
  parent: { id: string; number: string; title: string; type: TicketType }
  groupName: string
  assigneeName: string | null
  custom: Record<string, unknown>
  /** The status changes allowed now; a note is asked for where `requires` says. */
  moves?: { to: SubtaskStatus; requires?: 'reason' | 'note' }[]
}

export interface Subtask {
  id: string
  number: string
  status: SubtaskStatus
  priority: Priority
  title: string
  description: string
  onHoldReason: string | null
  closeNote: string | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
  custom: Record<string, unknown>
  parent: { id: string; number: string; title: string; type: TicketType; status: TicketStatus }
  group: Ref
  assignee: Ref | null
  createdBy: Ref
  allowedTransitions: { to: SubtaskStatus; requires?: SubtaskNote }[]
  canEdit: boolean
}

export type NoteKind = 'reason' | 'resolution' | 'comment'

export interface Activity {
  id: number
  action: string
  changes: Record<string, { from: unknown; to: unknown }> | null
  createdAt: string
  actor: Ref | null
}

export interface Attachment {
  id: string
  fileName: string
  contentType: string
  sizeBytes: number
  createdAt: string
}

export interface Comment {
  id: string
  body: string
  /** A work note: staff only. */
  internal: boolean
  createdAt: string
  author: Ref
  /** The duplicate it came from, when that was merged into this ticket. */
  mergedFrom: string | null
  attachments: Attachment[]
}

/** What the ticket page accepts as attachments; the API checks the bytes too. */
export const ATTACHMENT_ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.log,.csv,.docx,.xlsx,.pptx'
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
export const MAX_ATTACHMENTS = 5

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export interface Category {
  id: string
  name: string
  description: string | null
  defaultGroupId: string | null
  active: boolean
  /** Values of the columns admins added, by key. */
  custom?: Record<string, unknown>
}

export interface GroupMember {
  id: string
  name: string
  email: string
  active: boolean
  availability?: Availability
  /** What they may be given: each takes a role of its own. */
  works?: { tickets: boolean; problems: boolean; changes: boolean }
}

export interface Group {
  id: string
  name: string
  description: string | null
  email: string | null
  manager: { id: string; name: string } | null
  /** Told of new tickets that no routing rule sends anywhere: one group has it. */
  triage: boolean
  members: GroupMember[]
  /** Values of the columns admins added, by key. */
  custom?: Record<string, unknown>
}

export interface CatalogField {
  key: string
  label: string
  type: 'text' | 'textarea' | 'number' | 'select' | 'date' | 'checkbox'
  required?: boolean
  options?: string[]
}

export interface CatalogItem {
  id: string
  name: string
  description: string | null
  categoryId: string | null
  defaultPriority: Priority
  requiresApproval: boolean
  formFields: CatalogField[]
}

/** A catalog item as admins edit it: with its fulfilment group, state and approval chain. */
export interface CatalogItemAdmin extends CatalogItem {
  fulfilmentGroupId: string | null
  active: boolean
  visibility: Visibility
  approvers: { id: string; name: string; active: boolean }[]
  /** Values of the columns admins added, by key. */
  custom?: Record<string, unknown>
}

export type ApprovalState = 'pending' | 'approved' | 'rejected' | 'skipped'

export interface ApprovalStep {
  id: string
  step: number
  state: ApprovalState
  comment: string | null
  decidedAt: string | null
  approver: Ref
}

export interface ApprovalChain {
  steps: ApprovalStep[]
  /** The caller's step is next. */
  canDecide: boolean
  /** A change's board decides together: how many of them have to approve. */
  needed?: number
}

export interface ApprovalInboxItem {
  id: string
  step: number
  steps: number
  waitingSince: string
  /** One of these: a request, or a change whose board they're on. */
  ticket: { id: string; number: string; title: string; priority: Priority; createdAt: string } | null
  change: { id: string; number: string; title: string; type: string; plannedStart: string | null } | null
  requester: Ref
  catalogItem: Ref | null
}

export const STATUS_LABEL: Record<TicketStatus, string> = {
  new: 'New',
  pending_approval: 'Pending approval',
  assigned: 'Assigned',
  in_progress: 'In progress',
  on_hold: 'On hold',
  resolved: 'Resolved',
  closed: 'Closed',
  rejected: 'Rejected',
}

export const TYPE_LABEL: Record<TicketType, string> = { incident: 'Incident', service_request: 'Service request' }

export const PRIORITY_LABEL: Record<Priority, string> = {
  P1: 'P1: Service down for many users',
  P2: 'P2: Major function impaired',
  P3: 'P3: One user or small group blocked',
  P4: 'P4: Minor issue or question',
}

/** Companies, contacts or deals: activities on whichever of them they see. */
export const seesCustomers = (user: User) => can(user, 'companies', 'read') || can(user, 'contacts', 'read') || can(user, 'deals', 'read')
const hasRole = (user: User, ...roles: Role[]) => roles.some((r) => user.roles.includes(r))
/** Sales people who don't use the desk too: their menu and home page are about deals, and tickets aren't theirs. */
export const isSales = (user: User) => !usesDesk(user) && hasRole(user, 'sales', 'sales_manager') && can(user, 'deals', 'read')
/** Whether they look after other people's deals as well as their own. */
export const seesEveryDeal = (user: User) => !isSales(user) || hasRole(user, 'sales_manager')

/** Works with every employee record. */
export const isHr = (user: User) => !!user.hrEnabled && user.roles.includes('hr')

/** Someone from outside: they get the portal, without what's for the workspace's own people. */
export const isCustomer = (user: User) => user.roles.includes('customer')

/** Agents, managers and admins: they work tickets. */
export const isStaff = (user: User) => user.roles.some((r) => r === 'agent' || r === 'manager' || r === 'admin')

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export const formatDate = (iso: string) => dateTime.format(new Date(iso))

/** Everyone whose place is the desk: those who work tickets, and those with a role for one part of it. */
export const usesDesk = (user: User) => isStaff(user) || hasRole(user, ...ROLE_GROUPS[1].roles)
/** Whether ticket lists are the desk's for them, rather than their own tickets. */
export const readsTickets = (user: User) => isStaff(user) || hasRole(user, 'viewer', 'problem_manager')
/** Who may have something to approve: agents too, when they're in a change board's group. */
export const seesApprovals = (user: User) => isStaff(user) || hasRole(user, 'approver', 'change_manager')
/** Who sets up what a module runs on, as the API's policies have it. */
export const setsUp = (user: User, what: 'changes' | 'assets' | 'deals') =>
  can(user, what, 'read') && hasRole(user, 'admin', ({ changes: 'change_manager', assets: 'asset_manager', deals: 'sales_manager' } as const)[what])

/** People at the desk who may add to or change a table that imports from files (/import). */
export const canImport = (user: User) =>
  usesDesk(user) && (['incidents', 'requests', 'problems', 'changes', 'assets', 'companies', 'contacts', 'groups', 'categories', 'knowledge'] as const).some((t) => can(user, t, 'create') || can(user, t, 'write'))

export const isStaffRoles = (roles: Role[]) => roles.some((r) => r === 'agent' || r === 'manager' || r === 'admin')
/** Who a group can have: it owns problems, changes and assets as well as tickets. */
export const joinsGroups = (roles: Role[]) => isStaffRoles(roles) || roles.some((r) => r === 'problem_manager' || r === 'change_manager' || r === 'asset_manager')

export type KbStatus = 'draft' | 'published' | 'archived'
export const KB_STATUS_LABEL: Record<KbStatus, string> = { draft: 'Draft', published: 'Published', archived: 'Archived' }
export interface KbArticleSummary {
  id: string
  slug: string
  title: string
  excerpt: string
  status: KbStatus
  visibility?: Visibility
  category: { id: string; name: string } | null
  publishedAt: string | null
  updatedAt: string
}
export interface KbArticle extends Omit<KbArticleSummary, 'excerpt'> {
  body: string
  authorName: string
  createdAt: string
  canEdit: boolean
  /** The problem whose workaround it holds, for people who may see problems. */
  problem?: { number: string; title: string } | null
  /** Values of the columns admins added, by key. */
  custom?: Record<string, unknown>
}

/** Desk performance for tickets opened in a period (GET /reports/summary, staff only). */
export interface SlaOutcome {
  met: number
  breached: number
  running: number
  /** Met as a whole percentage of met and breached; null until a clock has an outcome. */
  compliance: number | null
}
export interface ReportSummary {
  from: string
  to: string
  bucket: 'day' | 'week' | 'month'
  timeZone: string
  trend: { start: string; created: number; resolved: number }[]
  sla: { response: SlaOutcome; resolution: SlaOutcome }
  resolution: { resolved: number; medianHours: number | null; p90Hours: number | null }
  atRisk: number
  breachedOpen: number
}
