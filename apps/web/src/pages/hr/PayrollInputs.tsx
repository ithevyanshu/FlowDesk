import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api } from '../../api'
import { MonthPicker, monthText, moveMonth } from '../../attendance'
import { formatDay } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, useRun } from '../../RecordParts'

interface Inputs {
  month: string
  days: number
  absencesUnpaid: boolean
  people: { number: string; name: string; joinedOn: string | null; lastWorkingDay: string | null; joiner: boolean; leaver: boolean; daysEmployed: number; unpaidLeave: number; absent: number; daysToPay: number; changes: string[] }[]
}

/** What payroll needs to know about a month, and the payslips that come back. HR only. */
export default function PayrollInputs() {
  const thisMonth = todayText().slice(0, 7)
  const [month, setMonth] = useState(moveMonth(thisMonth, Number(todayText().slice(8)) < 15 ? -1 : 0))
  const { data, error, reload } = useLoad<Inputs>(`/hr/payroll/inputs?month=${month}`)
  const absences = useRun(reload)
  const [details, setDetails] = useState(false)
  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/people', label: 'People' }} title="Payroll file" related={[{ to: '/people/attendance/team', label: 'Team attendance' }, { to: '/people/leave/report', label: 'Leave report' }]} />
      <MonthPicker month={month} last={thisMonth} onChange={setMonth} />
      {error && <p className="error">{error}</p>}
      {data && (
        <>
          {data.people.length ? (
            <div className="table-scroll">
              <table className="tickets people-table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th className="qty">Days employed</th>
                    <th className="qty">Unpaid leave</th>
                    <th className="qty">Absent</th>
                    <th className="qty">Days to pay</th>
                    <th>Changed this month</th>
                  </tr>
                </thead>
                <tbody>
                  {data.people.map((p) => (
                    <tr key={p.number}>
                      <td>
                        <Link to={`/people/${p.number}`}>{p.name}</Link>
                        <span className="meta">{[p.number, p.joiner && `joined ${formatDay(p.joinedOn)}`, p.leaver && `last day ${formatDay(p.lastWorkingDay)}`].filter(Boolean).join(', ')}</span>
                      </td>
                      <td className="qty">{p.daysEmployed}</td>
                      <td className="qty">{p.unpaidLeave || ''}</td>
                      <td className="qty">{p.absent || ''}</td>
                      <td className="qty">{p.daysToPay}</td>
                      <td>{p.changes.join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="empty">Nobody worked here in this month.</p>
          )}
          <p className="muted small">Days to pay are all the days of the month they were employed, weekends too, less unpaid leave{data.absencesUnpaid ? ' and absences' : ''}.</p>
          <label className="check">
            <input type="checkbox" checked={data.absencesUnpaid} disabled={absences.busy} onChange={(e) => void absences.run(() => api('/hr/settings', { method: 'PATCH', body: { absencesUnpaid: e.target.checked } }))} /> Don’t pay for days absent without leave
          </label>
          <ErrorLine>{absences.error}</ErrorLine>
          <h2>Send it to whoever runs payroll</h2>
          <label className="check">
            <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} /> With bank accounts, PAN and UAN
          </label>
          {details && <p className="hint">Each person’s history will say you took theirs. Send the file some way others can’t read, and delete it afterwards.</p>}
          <p>
            <a className="button" href={`/api/hr/payroll/inputs/file?month=${month}${details ? '&private=yes' : ''}`} download>
              Download the file
            </a>
          </p>
          <Payslips key={month} month={month} />
        </>
      )}
    </section>
  )
}

function Payslips({ month }: { month: string }) {
  const { data, reload } = useLoad<{ number: string; name: string; documentId: string | null }[]>(`/hr/payslips?month=${month}`)
  const { busy, error, run } = useRun(reload, 'Could not add them. Try again.')
  const missing = data?.filter((p) => !p.documentId) ?? []
  return (
    <>
      <h2>Payslips for {monthText(month)}</h2>
      <form
        className="noteform"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault()
          const form = e.currentTarget
          const body = new FormData(form)
          void run(async () => {
            await api('/hr/payslips', { body })
            form.reset()
          })
        }}
      >
        <input type="hidden" name="month" value={month} />
        <label>
          PDF files, one for each person
          <input type="file" name="files" accept="application/pdf,.pdf" multiple required />
          <span className="hint">Each name needs their employee number, such as EMP0001001.pdf. Up to 50 at once, 1 MB each. One added again takes the place of the first.</span>
        </label>
        <div className="row">
          <button type="submit" disabled={busy}>
            Add payslips
          </button>
        </div>
        <ErrorLine>{error}</ErrorLine>
      </form>
      {data && (
        <p className="muted">
          {data.length - missing.length} of {data.length} have theirs.
          {missing.length > 0 && missing.length < data.length && ` Not yet: ${missing.map((p) => p.name).join(', ')}.`}
        </p>
      )}
    </>
  )
}
