import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Link } from '../../nav/Link'
import { api, formatDate } from '../../api'
import { useHrMe } from '../../hr'
import { daysText, LEAVE_STATE_LABEL, LeaveState, spanText, todayText, useLoad, type LeaveRequest, type LeaveSpan, type LeaveStateName } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, useRun } from '../../RecordParts'

const STATES = Object.keys(LEAVE_STATE_LABEL) as LeaveStateName[]

/** Leave to decide, and who's away when: for managers and HR. Everyone else sees their own days and the holidays. */
export default function TeamLeave() {
  const me = useHrMe()
  const [params, setParams] = useSearchParams()
  const state = (STATES.find((s) => s === params.get('state')) ?? 'pending') as LeaveStateName
  const { data, error, reload } = useLoad<LeaveRequest[]>(`/hr/leave?state=${state}`)
  const deciding = me?.hr || !!me?.team || !!data?.length
  return (
    <section>
      <RecordHeader
        back={{ to: '/hr', label: 'HR home' }}
        title={deciding ? 'Leave requests' : 'Leave calendar'}
        related={[...(me?.number ? [{ to: '/hr/leave', label: 'My leave' }] : []), ...(me?.hr ? [{ to: '/hr/leave/setup', label: 'Leave setup' }] : [])]}
      />
      {deciding && (
        <div className="filters">
          <div className="tabs" role="group" aria-label="Which requests">
            {STATES.map((s) => (
              <button key={s} type="button" aria-pressed={s === state} className={s === state ? 'tab active' : 'tab'} onClick={() => setParams(s === 'pending' ? {} : { state: s })}>
                {LEAVE_STATE_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
      )}
      <ErrorLine>{error}</ErrorLine>
      {deciding && data?.length === 0 && <p className="empty">{state === 'pending' ? 'Nobody is waiting for an answer.' : 'None here.'}</p>}
      {deciding && !!data?.length && (
        <ul className="corrections">
          {data.map((r) => (
            <li key={r.id}>
              <p className="leave-line">
                <Link to={`/hr/people/${r.employee.number}`}>{r.employee.name}</Link> <strong>{spanText(r)}</strong> {r.state !== 'pending' && <LeaveState state={r.state} />}
              </p>
              <p className="muted small">
                {r.type}, {daysText(r.days)}, {r.number}, asked {formatDate(r.createdAt)}
                {r.state !== 'pending' && r.decidedBy && `, decided by ${r.decidedBy}`}
              </p>
              {r.reason && <p className="prewrap">{r.reason}</p>}
              {r.note && <p className="prewrap">Answer: {r.note}</p>}
              {!!r.alsoAway?.length && <p className="notice">Also away then: {r.alsoAway.join(', ')}</p>}
              {r.state === 'pending' && <Decide request={r} onDone={reload} />}
            </li>
          ))}
        </ul>
      )}
      <LeaveCalendar />
    </section>
  )
}

function Decide({ request: r, onDone }: { request: LeaveRequest; onDone: () => void }) {
  const [declining, setDeclining] = useState(false)
  const { busy, error, run } = useRun(onDone)
  const send = (decision: 'approve' | 'decline', note = '') => run(() => api(`/hr/leave/${r.id}/decide`, { body: { decision, note } }))
  return (
    <>
      {!r.yours && <p className="muted small">Waiting for {r.approver}. You can answer instead.</p>}
      {declining ? (
        <form
          className="noteform"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            void send('decline', String(new FormData(e.currentTarget).get('note') ?? ''))
          }}
        >
          <label>
            Why not?
            <input name="note" required minLength={3} maxLength={2000} autoFocus />
            <span className="hint">{r.employee.name} and HR see this.</span>
          </label>
          <div className="row">
            <button type="submit" disabled={busy}>
              Decline leave
            </button>
            <button type="button" className="secondary" onClick={() => setDeclining(false)}>
              Back
            </button>
          </div>
        </form>
      ) : (
        <div className="row leave-actions">
          <button type="button" className={r.yours ? undefined : 'secondary'} disabled={busy} onClick={() => void send('approve')}>
            Approve
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => setDeclining(true)}>
            Decline
          </button>
        </div>
      )}
      <ErrorLine>{error}</ErrorLine>
    </>
  )
}

interface CalendarData {
  leave: (LeaveSpan & { id: string; employee: { number: string; name: string }; type: string; state: 'pending' | 'approved' })[]
  workingDays: number[]
  holidays: { day: string; name: string; calendar: string }[]
}
const MONTH = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)

/** A month of who's away, one row a person. */
function LeaveCalendar() {
  const [at, setAt] = useState(() => ({ y: Number(todayText().slice(0, 4)), m: Number(todayText().slice(5, 7)) - 1 }))
  const [from, to] = [iso(at.y, at.m, 1), iso(at.y, at.m + 1, 0)]
  const { data, error } = useLoad<CalendarData>(`/hr/leave/calendar?from=${from}&to=${to}`)
  const today = todayText()
  const days = Array.from({ length: Number(to.slice(8)) }, (_, i) => iso(at.y, at.m, i + 1))
  const move = (n: number) => setAt(({ y, m }) => ({ y: new Date(Date.UTC(y, m + n, 1)).getUTCFullYear(), m: (m + n + 12) % 12 }))
  const people = [...new Map((data?.leave ?? []).map((l) => [l.employee.number, l.employee])).values()]
  const holidays = new Map((data?.holidays ?? []).map((h) => [h.day, h.name]))
  const off = (day: string) => holidays.has(day) || (data && !data.workingDays.includes(new Date(`${day}T00:00:00Z`).getUTCDay()))
  return (
    <section aria-labelledby="calendar-title" className="leave-calendar">
      <div className="related-list-head">
        <h2 id="calendar-title">{MONTH.format(new Date(Date.UTC(at.y, at.m, 1)))}</h2>
        <span className="related-list-actions">
          <button type="button" className="secondary small" onClick={() => move(-1)}>
            Previous month
          </button>
          <button type="button" className="secondary small" onClick={() => move(1)}>
            Next month
          </button>
        </span>
      </div>
      <ErrorLine>{error}</ErrorLine>
      <div className="table-scroll" role="region" aria-labelledby="calendar-title" tabIndex={0}>
        <table className="leave-month">
          <thead>
            <tr>
              <th scope="col">Name</th>
              {days.map((d) => (
                <th key={d} scope="col" className={[off(d) && 'off', d === today && 'today'].filter(Boolean).join(' ') || undefined} title={holidays.get(d)}>
                  {Number(d.slice(8))}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.number}>
                <th scope="row">
                  <Link to={`/hr/people/${p.number}`}>{p.name}</Link>
                </th>
                {days.map((d) => {
                  const l = data!.leave.find((x) => x.employee.number === p.number && x.fromDay <= d && x.toDay >= d)
                  const free = off(d)
                  if (!l || free) return <td key={d} className={free ? 'off' : undefined} />
                  const half = (l.halfStart && d === l.fromDay) || (l.halfEnd && d === l.toDay)
                  const label = `${l.type}${half ? ', half a day' : ''}${l.state === 'pending' ? ', not decided yet' : ''}`
                  return (
                    <td key={d} title={label}>
                      <span className={`leave-day ${l.state}${half ? ' half' : ''}`}>
                        <span className="sr-only">{label}</span>
                      </span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && !people.length && <p className="muted small">Nobody you can see is away this month.</p>}
      <p className="leave-key muted small">
        <span>
          <span className="leave-day approved" /> Approved
        </span>
        <span>
          <span className="leave-day pending" /> Waiting
        </span>
        <span>
          <span className="leave-day approved half" /> Half a day
        </span>
      </p>
      {!!data?.holidays.length && (
        <p className="small">
          Holidays:{' '}
          {[...new Set(data.holidays.map((h) => `${Number(h.day.slice(8))}, ${h.name}`))].join('; ')}
        </p>
      )}
    </section>
  )
}
