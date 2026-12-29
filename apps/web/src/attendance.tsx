// Attendance: what its pages share.
import { formatDay } from './hr'
import { ListTable, type Column } from './ListTable'

export type DayState = 'present' | 'short' | 'open' | 'missed_out' | 'absent' | 'leave' | 'half_leave' | 'holiday' | 'off' | 'none'
export interface DayRow {
  day: string
  state: DayState
  late: boolean
  minutes: number
  /** HH:MM, as the clock at work showed it. */
  checkIn: string | null
  checkOut: string | null
  label: string
  source: 'self' | 'correction' | 'hr' | 'import' | null
}
export interface Summary {
  present: number
  late: number
  short: number
  missedOut: number
  absent: number
  leave: number
  minutes: number
}
export interface Correction {
  id: string
  day: string
  checkIn: string
  checkOut: string
  reason: string
  state: 'pending' | 'approved' | 'declined'
  note: string
  decidedBy: string | null
  employee: { id: string; number: string; name: string }
  yours?: boolean
}
const STATE: Record<DayState, string> = { present: 'Worked', short: 'Short day', open: 'Here now', missed_out: 'No check-out', absent: 'Absent', leave: 'On leave', half_leave: 'Half day of leave', holiday: 'Holiday', off: 'Day off', none: '' }
const ATTENTION: DayState[] = ['short', 'missed_out', 'absent']
const SOURCE = { self: '', correction: 'Corrected', hr: 'Entered by HR', import: 'From a file' }

export const hoursText = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' })
export const moveMonth = (month: string, by: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7)

export function Totals({ of: s }: { of: Summary }) {
  const facts: [string, string | number][] = [
    ['Days worked', s.present],
    ['Hours', hoursText(s.minutes)],
    ['Late', s.late],
    ['Short', s.short],
    ['No check-out', s.missedOut],
    ['Leave', s.leave],
    ['Absent', s.absent],
  ]
  return (
    <dl className="facts plan-facts">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const DAYS: Column<DayRow>[] = [
  { key: 'day', label: 'Day', className: 'when', render: (d) => `${weekday.format(new Date(`${d.day}T00:00:00Z`))} ${formatDay(d.day)}`, sortValue: (d) => d.day },
  { key: 'in', label: 'In', render: (d) => (d.late ? <span className="late">{d.checkIn} late</span> : d.checkIn) },
  { key: 'out', label: 'Out', render: (d) => d.checkOut },
  { key: 'time', label: 'Time', className: 'qty', render: (d) => d.minutes > 0 && hoursText(d.minutes), sortValue: (d) => d.minutes },
  {
    key: 'what',
    label: 'What it was',
    render: (d) => (
      <>
        <span className={ATTENTION.includes(d.state) ? 'late' : undefined}>{STATE[d.state]}</span>
        {(d.label || (d.source && SOURCE[d.source])) && <span className="meta">{[d.label, d.source && SOURCE[d.source]].filter(Boolean).join(', ')}</span>}
      </>
    ),
  },
]

/** A month, one row a day. `onPick` adds a button to put a day right. */
export function DayTable({ days, action, onPick }: { days: DayRow[]; action?: string; onPick?: (day: DayRow) => void }) {
  const shown = days.filter((d) => d.state !== 'none')
  return (
    <ListTable
      list="attendance-days"
      columns={[
        ...DAYS,
        ...(onPick
          ? [
              {
                key: 'change',
                label: 'Change',
                action: true,
                render: (d: DayRow) => (
                  <button type="button" className="link" onClick={() => onPick(d)} aria-label={`${action} ${formatDay(d.day)}`}>
                    {action}
                  </button>
                ),
              },
            ]
          : []),
      ]}
      rows={shown}
      rowKey={(d) => d.day}
      rowClassName={(d) => (d.state === 'off' || d.state === 'holiday' ? 'day-off' : undefined)}
      empty="Nothing in this month"
    />
  )
}

const MONTH = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
export const monthText = (month: string) => MONTH.format(new Date(`${month}-01T00:00:00Z`))

export function MonthPicker({ month, onChange, last }: { month: string; onChange: (month: string) => void; last?: string }) {
  return (
    <div className="related-list-head">
      <h2>{monthText(month)}</h2>
      <span className="related-list-actions">
        <button type="button" className="secondary small" onClick={() => onChange(moveMonth(month, -1))}>
          Month before
        </button>
        <button type="button" className="secondary small" disabled={!!last && month >= last} onClick={() => onChange(moveMonth(month, 1))}>
          Month after
        </button>
      </span>
    </div>
  )
}
