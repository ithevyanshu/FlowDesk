import { Link } from 'react-router'
import { formatDate, PRIORITY_LABEL, type Priority, type User } from './api'
import { customFilterFields, type FilterField } from './conditions'
import { customColumns, type TableInfo } from './fields'
import type { Column } from './ListTable'
import type { LinkedRecord } from './RecordParts'

export type ProblemStatus = 'new' | 'investigating' | 'known_error' | 'resolved' | 'closed'
export const PROBLEM_STATUS_LABEL: Record<ProblemStatus, string> = {
  new: 'New',
  investigating: 'Investigating',
  known_error: 'Known error',
  resolved: 'Resolved',
  closed: 'Closed',
}
/** The dot each status is drawn with, from the ticket statuses' own. */
export const problemState = (status: string) => ({
  className: { new: 'new', investigating: 'in_progress', known_error: 'on_hold', resolved: 'resolved', closed: 'closed' }[status as ProblemStatus] ?? '',
  label: PROBLEM_STATUS_LABEL[status as ProblemStatus] ?? status,
})

export interface ProblemListItem {
  id: string
  number: string
  status: ProblemStatus
  priority: Priority
  title: string
  createdAt: string
  updatedAt: string
  resolvedAt: string | null
  groupName: string | null
  assigneeName: string | null
  incidentCount: number
  openIncidentCount: number
  custom: Record<string, unknown>
}

interface Ref {
  id: string
  name: string
}

export interface Problem {
  id: string
  number: string
  status: ProblemStatus
  priority: Priority
  title: string
  description: string
  rootCause: string
  workaround: string
  resolutionNote: string | null
  resolvedAt: string | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
  custom: Record<string, unknown>
  group: Ref | null
  assignee: Ref | null
  createdBy: Ref
  /** Its workaround as a knowledge article, for people who may read it. */
  article: { id: string; slug: string; title: string; status: string } | null
  incidents: LinkedRecord[]
  openIncidents: number
  allowedTransitions: { to: ProblemStatus; requires?: 'workaround' | 'resolution' | 'reason' }[]
  canEdit: boolean
  /** After resolving its incidents too: which were, and which couldn't be. */
  incidentResults?: { resolved: string[]; left: { number: string; reason: string }[] }
}

export function ProblemState({ status }: { status: ProblemStatus }) {
  const s = problemState(status)
  return <span className={`state ${s.className}`}>{s.label}</span>
}

/** Every column a problem list can show. */
export const problemColumns = (info?: TableInfo): Column<ProblemListItem>[] => [
  { key: 'number', label: 'Number', className: 'num', render: (p) => <Link to={`/problems/${p.number}`}>{p.number}</Link> },
  { key: 'title', label: 'Title', render: (p) => p.title },
  { key: 'priority', label: 'Priority', render: (p) => <span className={`prio ${p.priority}`}>{p.priority}</span> },
  { key: 'status', label: 'Status', render: (p) => <ProblemState status={p.status} />, text: (p) => PROBLEM_STATUS_LABEL[p.status] },
  {
    key: 'incidents',
    label: 'Incidents',
    render: (p) => (p.incidentCount ? `${p.incidentCount}${p.openIncidentCount ? `, ${p.openIncidentCount} open` : ''}` : <span className="muted">None</span>),
    sortValue: (p) => p.incidentCount,
  },
  { key: 'group', label: 'Assignment group', render: (p) => p.groupName ?? <span className="muted">Not assigned</span> },
  { key: 'assignee', label: 'Assigned to', render: (p) => p.assigneeName ?? <span className="muted">Nobody yet</span> },
  { key: 'opened', label: 'Opened', className: 'when', render: (p) => formatDate(p.createdAt), sortValue: (p) => p.createdAt },
  { key: 'updated', label: 'Updated', className: 'when', render: (p) => formatDate(p.updatedAt), sortValue: (p) => p.updatedAt, default: false },
  {
    key: 'resolved',
    label: 'Resolved',
    className: 'when',
    render: (p) => (p.resolvedAt ? formatDate(p.resolvedAt) : <span className="muted">Open</span>),
    sortValue: (p) => p.resolvedAt,
    default: false,
  },
  ...customColumns<ProblemListItem>(info),
]

/** What a problem list filters on: the API's PROBLEM_FILTERS, plus the columns admins added. */
export function problemFilterFields(info?: TableInfo): FilterField[] {
  const text = (key: string, label: string): FilterField => ({ key, label, kind: 'text' })
  return [
    text('number', 'Number'),
    text('title', 'Title'),
    text('description', 'Description'),
    text('rootCause', 'Root cause'),
    text('workaround', 'Workaround'),
    { key: 'status', label: 'Status', kind: 'choice', choices: Object.entries(PROBLEM_STATUS_LABEL).map(([value, label]) => ({ value, label })) },
    { key: 'priority', label: 'Priority', kind: 'choice', choices: Object.keys(PRIORITY_LABEL).map((p) => ({ value: p, label: p })) },
    text('group', 'Assignment group'),
    text('assignee', 'Assigned to'),
    { key: 'opened', label: 'Opened', kind: 'date' },
    { key: 'updated', label: 'Updated', kind: 'date' },
    { key: 'resolved', label: 'Resolved', kind: 'date' },
    ...customFilterFields(info),
  ]
}

/** The lists a problem page leads to. */
export const problemLinks = (user: User) => [
  ...(user.access?.incidents?.read ? [{ to: '/incidents', label: 'Incidents' }] : []),
  ...(user.access?.knowledge?.read ? [{ to: '/kb', label: 'Knowledge base' }] : []),
]
