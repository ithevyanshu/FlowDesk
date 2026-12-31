// Someone's own leave, pay and attendance, on the employee portal's home and on dashboards.
import { hoursText, monthText, type Summary } from '../../attendance'
import { formatDay } from '../../hr'
import { daysText, LeaveState, spanText, todayText, type MyLeave } from '../../leave'
import { useShared } from '../../useShared'
import { RowList, WidgetPanel } from '../../WidgetPanel'

export function LeaveLeft({ title = 'Leave left' }: { title?: string }) {
  const load = useShared<MyLeave>('/hr/leave/mine')
  return (
    <WidgetPanel title={title} more={{ to: '/hr/leave', label: 'My leave' }} load={load}>
      {(data) => {
        const counted = data.balances.filter((b) => b.balance !== null)
        return (
          <>
            {counted.length ? (
              <dl className="hr-facts">
                {counted.map((b) => (
                  <div key={b.typeId}>
                    <dt>{b.name}</dt>
                    <dd>{daysText(b.balance!)}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="muted">HR hasn’t set up leave you save up.</p>
            )}
            <p className="muted small">For the leave year to {formatDay(data.year.to)}</p>
          </>
        )
      }}
    </WidgetPanel>
  )
}

export function TimeOff({ title = 'Your time off' }: { title?: string }) {
  const load = useShared<MyLeave>('/hr/leave/mine')
  const today = todayText()
  return (
    <WidgetPanel title={title} load={load}>
      {(data) => {
        const coming = data.requests.filter((r) => r.toDay >= today && (r.state === 'approved' || r.state === 'pending')).sort((a, b) => a.fromDay.localeCompare(b.fromDay))
        return coming.length ? (
          <ul className="customer-list">
            {coming.slice(0, 4).map((r) => (
              <li key={r.id}>
                <strong>{spanText(r)}</strong>
                <span>
                  <span className="muted">{r.type}</span> <LeaveState state={r.state} />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">None planned.</p>
        )
      }}
    </WidgetPanel>
  )
}

export function PayslipsPanel({ title = 'Payslips' }: { title?: string }) {
  const load = useShared<{ id: string; month: string }[]>('/hr/payslips/mine')
  return (
    <WidgetPanel title={title} more={{ to: '/hr/payslips', label: 'All payslips' }} load={load}>
      {(slips) => <RowList rows={slips.slice(0, 3).map((s) => ({ key: s.id, to: `/hr/payslips/${s.id}`, title: monthText(s.month) }))} empty="None yet." />}
    </WidgetPanel>
  )
}

interface MyMonth {
  on: boolean
  selfCheckIn?: boolean
  next?: 'in' | 'out' | null
  since?: string | null
  until?: string | null
  summary?: Summary
}
export function AttendancePanel({ title = 'Your attendance this month' }: { title?: string }) {
  const load = useShared<MyMonth>(`/hr/attendance/mine?month=${todayText().slice(0, 7)}`)
  return (
    <WidgetPanel title={title} more={{ to: '/hr/attendance', label: 'My attendance' }} load={load}>
      {(m) =>
        !m.on || !m.summary ? (
          <p className="muted">Attendance isn’t kept here.</p>
        ) : (
          <>
            {m.selfCheckIn && <p>{m.next === 'out' ? `You checked in at ${m.since}.` : m.next === 'in' ? 'You haven’t checked in today.' : `You worked from ${m.since} to ${m.until} today.`}</p>}
            <dl className="hr-facts">
              {(
                [
                  ['Days worked', m.summary.present],
                  ['Hours', hoursText(m.summary.minutes)],
                  ['Days of leave', m.summary.leave],
                  ['Absent', m.summary.absent],
                ] as const
              ).map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </>
        )
      }
    </WidgetPanel>
  )
}
