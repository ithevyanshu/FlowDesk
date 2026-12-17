export type Role = 'requester' | 'agent' | 'approver' | 'manager' | 'admin'
export const ROLES: Role[] = ['requester', 'agent', 'approver', 'manager', 'admin']
export const ROLE_LABEL: Record<Role, string> = { requester: 'Requester', agent: 'Agent', approver: 'Approver', manager: 'Manager', admin: 'Admin' }

export interface User {
  id: string
  email: string
  name: string
  emailVerified: boolean
  roles: Role[]
  /** An admin chose the password: the app asks for a new one before anything else. */
  passwordChangeRequired?: boolean
  availability?: Availability
  /** How far this person's roles reach into each table (from /me). */
  access?: Partial<Record<AccessTable, AccessLevel>>
}

export type Availability = 'available' | 'busy' | 'away' | 'offline'
export const AVAILABILITY_LABEL: Record<Availability, string> = { available: 'Available', busy: 'Busy', away: 'Away', offline: 'Offline' }
export const AVAILABILITY_NOTE: Record<Availability, string> = {
  available: 'Taking new work',
  busy: 'Working, but not taking new tickets',
  away: 'Back soon',
  offline: 'Not working today',
}

export type AccessTable = 'incidents' | 'requests' | 'users' | 'groups' | 'categories' | 'catalog' | 'knowledge' | 'reports'
export type AccessLevel = 'none' | 'read' | 'write'
export const ACCESS_TABLES: AccessTable[] = ['incidents', 'requests', 'users', 'groups', 'categories', 'catalog', 'knowledge', 'reports']
export const ACCESS_TABLE_LABEL: Record<AccessTable, string> = {
  incidents: 'Incidents',
  requests: 'Service requests',
  users: 'Users',
  groups: 'Groups',
  categories: 'Categories',
  catalog: 'Service catalog',
  knowledge: 'Knowledge base',
  reports: 'Reports and dashboard',
}
const RANK: Record<AccessLevel, number> = { none: 0, read: 1, write: 2 }
/** Whether the user's roles reach this far into a table. The API checks the same rules. */
export const can = (user: User, table: AccessTable, need: 'read' | 'write') => RANK[user.access?.[table] ?? 'none'] >= RANK[need]

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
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
    throw new ApiError(res.status, message)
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
  createdAt: string
  updatedAt: string
  /** The resolution clock; null when none runs (awaiting approval, or no SLA policy). */
  sla: { dueAt: string; state: SlaState } | null
}

export type SlaState = 'on_track' | 'at_risk' | 'breached' | 'paused' | 'met'
export interface Sla {
  kind: 'response' | 'resolution'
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
  canEdit: boolean
  slas: Sla[]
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
}

export interface GroupMember {
  id: string
  name: string
  email: string
  active: boolean
  availability?: Availability
}

export interface Group {
  id: string
  name: string
  description: string | null
  email: string | null
  manager: { id: string; name: string } | null
  members: GroupMember[]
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
  approvers: { id: string; name: string; active: boolean }[]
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
}

export interface ApprovalInboxItem {
  id: string
  step: number
  steps: number
  waitingSince: string
  ticket: { id: string; number: string; title: string; priority: Priority; createdAt: string }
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
  P1: 'P1 – Service down for many users',
  P2: 'P2 – Major function impaired',
  P3: 'P3 – One user or small group blocked',
  P4: 'P4 – Minor issue or question',
}

export const isStaff = (user: User) => user.roles.some((r) => r === 'agent' || r === 'manager' || r === 'admin')

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export const formatDate = (iso: string) => dateTime.format(new Date(iso))

export const isStaffRoles = (roles: Role[]) => roles.some((r) => r === 'agent' || r === 'manager' || r === 'admin')

export type KbStatus = 'draft' | 'published' | 'archived'
export const KB_STATUS_LABEL: Record<KbStatus, string> = { draft: 'Draft', published: 'Published', archived: 'Archived' }
export interface KbArticleSummary {
  id: string
  slug: string
  title: string
  excerpt: string
  status: KbStatus
  category: { id: string; name: string } | null
  publishedAt: string | null
  updatedAt: string
}
export interface KbArticle extends Omit<KbArticleSummary, 'excerpt'> {
  body: string
  authorName: string
  createdAt: string
  canEdit: boolean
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
