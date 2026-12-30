import { Link } from 'react-router'
import { formatDate, type Group, setsUp, type User } from './api'
import { withTableFields, type FilterField } from './conditions'
import { customColumns, type TableInfo } from './fields'
import type { Column } from './ListTable'
import type { LinkedRecord } from './RecordParts'

export type ChangeType = 'standard' | 'normal' | 'emergency'
export type ChangeLevel = 'low' | 'medium' | 'high'
export type ChangeStatus = 'new' | 'assess' | 'authorize' | 'scheduled' | 'implement' | 'review' | 'closed' | 'cancelled'
export type ChangeOutcome = 'successful' | 'with_issues' | 'backed_out'

export const CHANGE_TYPE_LABEL: Record<ChangeType, string> = { standard: 'Standard', normal: 'Normal', emergency: 'Emergency' }
export const LEVEL_LABEL: Record<ChangeLevel, string> = { low: 'Low', medium: 'Medium', high: 'High' }
export const OUTCOME_LABEL: Record<ChangeOutcome, string> = { successful: 'Successful', with_issues: 'Done, with issues', backed_out: 'Backed out' }
export const CHANGE_STATUS_LABEL: Record<ChangeStatus, string> = {
  new: 'New',
  assess: 'Assess',
  authorize: 'Authorize',
  scheduled: 'Scheduled',
  implement: 'Implement',
  review: 'Review',
  closed: 'Closed',
  cancelled: 'Cancelled',
}
/** The dot each status is drawn with, from the ticket statuses' own. */
const STATE_CLASS: Record<ChangeStatus, string> = {
  new: 'new',
  assess: 'assigned',
  authorize: 'pending_approval',
  scheduled: 'assigned',
  implement: 'in_progress',
  review: 'on_hold',
  closed: 'closed',
  cancelled: 'cancelled',
}
export const changeState = (status: string) => ({
  className: STATE_CLASS[status as ChangeStatus] ?? '',
  label: CHANGE_STATUS_LABEL[status as ChangeStatus] ?? status,
})

export function ChangeState({ status }: { status: ChangeStatus }) {
  const s = changeState(status)
  return <span className={`state ${s.className}`}>{s.label}</span>
}

interface Ref {
  id: string
  name: string
}

export interface ChangeListItem {
  id: string
  number: string
  type: ChangeType
  status: ChangeStatus
  risk: ChangeLevel
  impact: ChangeLevel
  title: string
  services: string[]
  plannedStart: string | null
  plannedEnd: string | null
  createdAt: string
  updatedAt: string
  groupName: string | null
  assigneeName: string | null
  custom: Record<string, unknown>
}

export interface Blackout {
  id: string
  name: string
  reason: string
  startsAt: string
  endsAt: string
}

export interface Change extends Omit<ChangeListItem, 'groupName' | 'assigneeName'> {
  description: string
  implementationPlan: string
  backoutPlan: string
  testPlan: string
  overrideReason: string | null
  outcome: ChangeOutcome | null
  closeNote: string | null
  startedAt: string | null
  finishedAt: string | null
  closedAt: string | null
  group: Ref | null
  assignee: Ref | null
  createdBy: Ref
  template: Ref | null
  tickets: LinkedRecord[]
  problems: LinkedRecord[]
  conflicts: { id: string; number: string; title: string; status: ChangeStatus; services: string[]; plannedStart: string; plannedEnd: string }[]
  blackouts: Blackout[]
  allowedTransitions: { to: ChangeStatus; requires?: 'reason' | 'result' | 'review' }[]
  /** What still has to be filled in before it can be approved or scheduled. */
  missing: string[]
  canEdit: boolean
  canEditPlan: boolean
  canLink: boolean
}

export interface ChangeTemplate {
  id: string
  name: string
  description: string
  risk: ChangeLevel
  impact: ChangeLevel
  services: string[]
  implementationPlan: string
  backoutPlan: string
  testPlan: string
  assignedGroupId: string | null
  groupName: string | null
  approved: boolean
}

export interface ChangeSetup {
  settings: {
    boardGroupId: string | null
    /** Null: everyone on it. */
    boardApprovals: number | null
    emergencyGroupId: string | null
    emergencyApprovals: number | null
  }
  templates: ChangeTemplate[]
  blackouts: Blackout[]
  /** Service names used so far, to suggest. */
  services: string[]
}

export interface CalendarChange {
  id: string
  number: string
  title: string
  type: ChangeType
  status: ChangeStatus
  risk: ChangeLevel
  services: string[]
  plannedStart: string
  plannedEnd: string
  groupName: string | null
  conflicts: { number: string; services: string[] }[]
}

/** The group that approves a kind of change, or null when nobody has to. */
export function boardName(setup: ChangeSetup | null, groups: Group[], type: ChangeType) {
  if (!setup || type === 'standard') return null
  const { boardGroupId, emergencyGroupId } = setup.settings
  const id = type === 'emergency' ? (emergencyGroupId ?? boardGroupId) : boardGroupId
  return groups.find((g) => g.id === id)?.name ?? null
}

/** A moment as a datetime-local input holds it, in the person's own time. */
export const toLocalInput = (iso: string | null | undefined) => {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
/** The moment in a datetime-local input, or null when it's empty. */
export const fromLocalInput = (value: FormDataEntryValue | null) => (value ? new Date(String(value)).toISOString() : null)
export const readServices = (value: FormDataEntryValue | null) =>
  String(value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

/** Every column a change list can show. */
export const changeColumns = (info?: TableInfo): Column<ChangeListItem>[] => [
  { key: 'number', label: 'Number', className: 'num', render: (c) => <Link to={`/changes/${c.number}`}>{c.number}</Link> },
  { key: 'title', label: 'Title', render: (c) => c.title },
  { key: 'type', label: 'Type', render: (c) => CHANGE_TYPE_LABEL[c.type] },
  { key: 'status', label: 'Status', render: (c) => <ChangeState status={c.status} />, text: (c) => CHANGE_STATUS_LABEL[c.status] },
  { key: 'risk', label: 'Risk', render: (c) => LEVEL_LABEL[c.risk] },
  { key: 'impact', label: 'Impact', render: (c) => LEVEL_LABEL[c.impact], default: false },
  { key: 'services', label: 'Services', render: (c) => (c.services.length ? c.services.join(', ') : <span className="muted">None named</span>), sortable: false },
  { key: 'plannedStart', label: 'Planned start', className: 'when', render: (c) => (c.plannedStart ? formatDate(c.plannedStart) : <span className="muted">Not planned</span>) },
  { key: 'plannedEnd', label: 'Planned end', className: 'when', render: (c) => (c.plannedEnd ? formatDate(c.plannedEnd) : <span className="muted">Not planned</span>), default: false },
  { key: 'group', label: 'Assignment group', render: (c) => c.groupName ?? <span className="muted">Not assigned</span> },
  { key: 'assignee', label: 'Assigned to', render: (c) => c.assigneeName ?? <span className="muted">Nobody yet</span> },
  { key: 'opened', label: 'Opened', className: 'when', render: (c) => formatDate(c.createdAt), default: false },
  { key: 'updated', label: 'Updated', className: 'when', render: (c) => formatDate(c.updatedAt), default: false },
  ...customColumns<ChangeListItem>(info),
]

const choices = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }))

/** What a change list filters on: the API's CHANGE_FILTERS, plus the columns admins added. */
export function changeFilterFields(info?: TableInfo): FilterField[] {
  const text = (key: string, label: string): FilterField => ({ key, label, kind: 'text' })
  return withTableFields(
    [
      text('number', 'Number'),
      text('title', 'Title'),
      text('description', 'Description'),
      { key: 'type', label: 'Type', kind: 'choice', choices: choices(CHANGE_TYPE_LABEL) },
      { key: 'status', label: 'Status', kind: 'choice', choices: choices(CHANGE_STATUS_LABEL) },
      { key: 'risk', label: 'Risk', kind: 'choice', choices: choices(LEVEL_LABEL) },
      { key: 'impact', label: 'Impact', kind: 'choice', choices: choices(LEVEL_LABEL) },
      { key: 'outcome', label: 'Outcome', kind: 'choice', choices: choices(OUTCOME_LABEL) },
      text('services', 'Services'),
      text('group', 'Assignment group'),
      text('assignee', 'Assigned to'),
      { key: 'plannedStart', label: 'Planned start', kind: 'date' },
      { key: 'plannedEnd', label: 'Planned end', kind: 'date' },
      { key: 'opened', label: 'Opened', kind: 'date' },
      { key: 'updated', label: 'Updated', kind: 'date' },
    ],
    info,
  )
}

/** The pages a change page leads to. */
export const changeLinks = (user: User) => [
  { to: '/changes', label: 'Changes' },
  { to: '/changes/calendar', label: 'Change calendar' },
  { to: '/changes/setup', label: setsUp(user, 'changes') ? 'Boards, templates and blackouts' : 'Templates and blackouts' },
]
