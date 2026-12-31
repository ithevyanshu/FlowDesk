import { useState } from 'react'
import { Link } from '../../nav/Link'
import { api } from '../../api'
import { hoursText, MonthPicker, type Correction, type Summary } from '../../attendance'
import { formatDay, useHrMe, useHrHome } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'
import { ListTable, type Column } from '../../ListTable'

type Row = Summary & { id: string; number: string; name: string }
const days = (key: 'present' | 'late' | 'short' | 'missedOut' | 'leave' | 'absent', label: string): Column<Row> => ({ key, label, className: 'qty', render: (p) => p[key], sortValue: (p) => p[key] })
const columns = (month: string): Column<Row>[] => [
  { key: 'name', label: 'Person', render: (p) => <Link to={`/hr/people/${p.number}?month=${month}`}>{p.name}</Link> },
  { key: 'number', label: 'Number', className: 'num', render: (p) => p.number, default: false },
  days('present', 'Days worked'),
  { key: 'minutes', label: 'Hours', className: 'qty', render: (p) => hoursText(p.minutes), sortValue: (p) => p.minutes },
  days('late', 'Late'),
  days('short', 'Short'),
  days('missedOut', 'No check-out'),
  days('leave', 'Leave'),
  days('absent', 'Absent'),
]

/** Corrections waiting for an answer, and each person's month. For managers and HR. */
export default function TeamAttendance() {
  const home = useHrHome()
  const me = useHrMe()
  const thisMonth = todayText().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const asked = useLoad<Correction[]>('/hr/attendance/corrections')
  const { data, error, reload } = useLoad<{ on: boolean; people: Row[] }>(`/hr/attendance/summary?month=${month}`)
  return (
    <section>
      <RecordHeader
        back={home}
        title="Team attendance"
        related={[...(me?.number ? [{ to: '/hr/attendance', label: 'My attendance' }] : []), ...(me?.hr ? [{ to: '/hr/attendance/setup', label: 'Attendance setup' }] : [])]}
      />
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data && !data.on && <p className="empty">Attendance isn’t kept here{me?.hr ? ' yet. Switch it on under Attendance setup.' : '.'}</p>}
      {!!asked.data?.length && (
        <>
          <h2>Corrections to answer</h2>
          <ul className="corrections">
            {asked.data.map((c) => (
              <Answer key={c.id} correction={c} onDone={() => (asked.reload(), reload())} />
            ))}
          </ul>
        </>
      )}
      {data?.on && (
        <>
          <MonthPicker month={month} last={thisMonth} onChange={setMonth} />
          <ListTable list="team-attendance" columns={columns(month)} rows={data.people} rowKey={(p) => p.id} empty="Nobody reports to you" />
          {data.people.length > 0 && (
            <p>
              <a className="button secondary" href={`/api/hr/attendance/summary?month=${month}&format=csv`} download>
                Download as CSV
              </a>
            </p>
          )}
        </>
      )}
    </section>
  )
}

function Answer({ correction: c, onDone }: { correction: Correction; onDone: () => void }) {
  const [declining, setDeclining] = useState(false)
  const [note, setNote] = useState('')
  const { busy, error, run } = useRun(onDone)
  const send = (decision: 'approve' | 'decline') => void run(() => api(`/hr/attendance/corrections/${c.id}/decide`, { body: { decision, note } }))
  return (
    <li>
      <p>
        <Link to={`/hr/people/${c.employee.number}`}>{c.employee.name}</Link>, {formatDay(c.day)}: {c.checkIn} to {c.checkOut}
        {!c.yours && <span className="muted"> (someone else has been asked)</span>}
      </p>
      <p className="prewrap muted">{c.reason}</p>
      {declining && (
        <label>
          Why not?
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} autoFocus />
        </label>
      )}
      <div className="leave-actions">
        {!declining && (
          <button type="button" disabled={busy} onClick={() => send('approve')}>
            Approve
          </button>
        )}
        <button type="button" className="secondary" disabled={busy || (declining && note.trim().length < 3)} onClick={() => (declining ? send('decline') : setDeclining(true))}>
          Decline
        </button>
        {declining && (
          <button type="button" className="link" onClick={() => setDeclining(false)}>
            Go back
          </button>
        )}
      </div>
      <ErrorLine>{error}</ErrorLine>
    </li>
  )
}
