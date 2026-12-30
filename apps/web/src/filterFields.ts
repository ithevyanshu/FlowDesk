// The fields each paged list filters on, matching the API's TICKET_FILTERS and SUBTASK_FILTERS.
import { can, type Priority, PRIORITY_LABEL, readsTickets, STATUS_LABEL, SUBTASK_STATUS_LABEL, SUBTASK_STATUSES, type TicketStatus, type TicketType, TYPE_LABEL, type User } from './api'
import { withTableFields, type FilterField } from './conditions'
import type { TableInfo } from './fields'

const PRIORITIES = Object.keys(PRIORITY_LABEL) as Priority[]

/** What a ticket list filters on: the API's TICKET_FILTERS, plus one table's added columns. */
export function ticketFilterFields(user: User, type?: TicketType, added?: TableInfo): FilterField[] {
  const text = (key: string, label: string): FilterField => ({ key, label, kind: 'text' })
  return withTableFields(
    [
      text('number', 'Number'),
      text('title', 'Title'),
      text('description', 'Description'),
      ...(type ? [] : [{ key: 'type', label: 'Type', kind: 'choice' as const, choices: (['incident', 'service_request'] as TicketType[]).map((t) => ({ value: t, label: TYPE_LABEL[t] })) }]),
      { key: 'priority', label: 'Priority', kind: 'choice', choices: PRIORITIES.map((p) => ({ value: p, label: p })) },
      { key: 'status', label: 'Status', kind: 'choice', choices: (Object.keys(STATUS_LABEL) as TicketStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] })) },
      text('category', 'Category'),
      ...(readsTickets(user) ? [text('requester', 'Requester')] : []),
      ...(can(user, 'companies', 'read') ? [text('company', 'Company')] : []),
      ...(can(user, 'contacts', 'read') ? [text('contact', 'Contact')] : []),
      text('group', 'Assignment group'),
      text('assignee', 'Assigned to'),
      { key: 'opened', label: 'Opened', kind: 'date' },
      { key: 'updated', label: 'Updated', kind: 'date' },
      { key: 'resolved', label: 'Resolved', kind: 'date' },
    ],
    added,
  )
}

/** What a subtask list filters on: the API's SUBTASK_FILTERS, plus the columns admins added. */
export function subtaskFilterFields(info?: TableInfo): FilterField[] {
  const text = (key: string, label: string): FilterField => ({ key, label, kind: 'text' })
  return withTableFields(
    [
      text('number', 'Number'),
      text('title', 'Title'),
      text('description', 'Description'),
      { key: 'status', label: 'Status', kind: 'choice', choices: SUBTASK_STATUSES.map((s) => ({ value: s, label: SUBTASK_STATUS_LABEL[s] })) },
      { key: 'priority', label: 'Priority', kind: 'choice', choices: PRIORITIES.map((p) => ({ value: p, label: p })) },
      text('parent', 'Parent number'),
      text('parentTitle', 'Parent title'),
      text('group', 'Assignment group'),
      text('assignee', 'Assigned to'),
      { key: 'opened', label: 'Opened', kind: 'date' },
      { key: 'updated', label: 'Updated', kind: 'date' },
      { key: 'closed', label: 'Closed', kind: 'date' },
    ],
    info,
  )
}
