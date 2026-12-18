import { Link } from 'react-router'
import { formatDate, formatMinutes, SLA_KIND_LABEL, SLA_LABEL, TYPE_LABEL, type Sla, type SlaDefinition, type TicketSla } from './api'
import type { Column } from './ListTable'

/** How a clock stands, in words: met or missed, or how long is left. */
export function slaDetail(s: Pick<Sla, 'targetMinutes' | 'stoppedAt' | 'dueAt' | 'minutesLeft' | 'pausedAt'>) {
  const target = formatMinutes(s.targetMinutes)
  if (s.stoppedAt) {
    const late = new Date(s.stoppedAt) > new Date(s.dueAt)
    return `${late ? 'Missed' : 'Within'} the ${target} target`
  }
  const left = s.minutesLeft ?? 0
  if (left < 0) return `Overdue by ${formatMinutes(left)}`
  if (s.pausedAt) return `${formatMinutes(left)} left when work resumes`
  return `${formatMinutes(left)} left`
}

export const dueText = (s: Pick<Sla, 'stoppedAt' | 'dueAt'>) => (s.stoppedAt ? `Stopped ${formatDate(s.stoppedAt)}` : formatDate(s.dueAt))

/** '4h, working hours' or '15m, around the clock'. */
export const targetText = (minutes: number, businessHours: boolean) => `${formatMinutes(minutes)}, ${businessHours ? 'working hours' : 'around the clock'}`

export const definitionSchedule = (d: Pick<SlaDefinition, 'calendarId' | 'calendarName'>) => (d.calendarId ? (d.calendarName ?? 'Working hours') : 'Around the clock')

/** A clock as a row: from the list of every ticket's SLAs, or on the ticket itself (no ticket). */
export type ClockRow = Omit<TicketSla, 'ticket'> & { ticket?: TicketSla['ticket'] }

/** The columns a ticket SLA has; the ticket's own page leaves out the ticket. */
export function ticketSlaColumns(withTicket: boolean): Column<ClockRow>[] {
  return [
    ...(withTicket
      ? [
          { key: 'ticket', label: 'Ticket', render: (s: ClockRow) => <Link to={`/tickets/${s.ticket!.number}`}>{s.ticket!.number}</Link>, className: 'num' },
          { key: 'title', label: 'Title', render: (s: ClockRow) => s.ticket!.title },
          { key: 'type', label: 'Type', render: (s: ClockRow) => TYPE_LABEL[s.ticket!.type], default: false },
          { key: 'priority', label: 'Priority', render: (s: ClockRow) => <span className={`prio ${s.ticket!.priority}`}>{s.ticket!.priority}</span> },
        ]
      : []),
    { key: 'definition', label: 'SLA definition', render: (s) => <Link to={`/slas/${s.definition.id}`}>{s.definition.name}</Link> },
    { key: 'kind', label: 'Clock', render: (s) => SLA_KIND_LABEL[s.kind] },
    { key: 'target', label: 'Target', render: (s) => targetText(s.targetMinutes, s.businessHours) },
    { key: 'state', label: 'Stage', render: (s) => <span className={`sla-due ${s.state}`}>{SLA_LABEL[s.state]}</span> },
    { key: 'left', label: 'Time left', render: (s) => slaDetail(s) },
    { key: 'started', label: 'Started', render: (s) => formatDate(s.startedAt), sortValue: (s) => s.startedAt, className: 'when', default: false },
    { key: 'due', label: 'Due', render: (s) => dueText(s), sortValue: (s) => s.dueAt, className: 'when' },
    { key: 'breached', label: 'Breached', render: (s) => (s.breachedAt ? formatDate(s.breachedAt) : <span className="muted">No</span>), sortValue: (s) => s.breachedAt, className: 'when', default: false },
  ]
}

