import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api'
import { hoursText, MonthPicker, type Correction, type Summary } from '../../attendance'
import { formatDay, useHrMe } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, useRun } from '../../RecordParts'

/** Corrections waiting for an answer, and each person's month. For managers and HR. */
export default function TeamAttendance() {
  const me = useHrMe()
  const thisMonth = todayText().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const asked = useLoad<Correction[]>('/hr/attendance/corrections')
  const { data, error, reload } = useLoad<{ on: boolean; people: (Summary & { id: string; number: string; name: string })[] }>(`/hr/attendance/summary?month=${month}`)
  return (
    <section className="narrow-wide">
      <RecordHeader
        back={{ to: '/people', label: 'People' }}
        title="Team attendance"
        related={[{ to: '/people/attendance', label: 'My attendance' }, ...(me?.hr ? [{ to: '/people/attendance/setup', label: 'Attendance setup' }] : [])]}
      />
      {error && <p className="error">{error}</p>}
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
          {data.people.length ? (
            <>
              <div className="table-scroll">
                <table className="tickets people-table">
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th className="qty">Days worked</th>
                      <th className="qty">Hours</th>
                      <th className="qty">Late</th>
                      <th className="qty">Short</th>
                      <th className="qty">No check-out</th>
                      <th className="qty">Leave</th>
                      <th className="qty">Absent</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.people.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <Link to={`/people/${p.number}?month=${month}`}>{p.name}</Link>
                        </td>
                        <td className="qty">{p.present}</td>
                        <td className="qty">{hoursText(p.minutes)}</td>
                        <td className="qty">{p.late}</td>
                        <td className="qty">{p.short}</td>
                        <td className="qty">{p.missedOut}</td>
                        <td className="qty">{p.leave}</td>
                        <td className="qty">{p.absent}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>
                <a className="button secondary" href={`/api/hr/attendance/summary?month=${month}&format=csv`} download>
                  Download as CSV
                </a>
              </p>
            </>
          ) : (
            <p className="empty">Nobody reports to you.</p>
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
        <Link to={`/people/${c.employee.number}`}>{c.employee.name}</Link>, {formatDay(c.day)}: {c.checkIn} to {c.checkOut}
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
