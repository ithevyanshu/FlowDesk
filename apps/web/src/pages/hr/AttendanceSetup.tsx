import { type FormEvent } from 'react'
import { api } from '../../api'
import { formatDay } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'
import { CsvImport } from './CsvImport'

interface Settings {
  attendanceSince: string | null
  selfCheckIn: boolean
  graceMinutes: number
  fullDayMinutes: number
}

/** Whether attendance is kept, what late and short mean, and bringing it in from a door system. HR only. */
export default function AttendanceSetup() {
  const { data, error, reload } = useLoad<Settings>('/hr/settings')
  const { busy, error: failed, run } = useRun(reload)
  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/hr/attendance/team', label: 'Team attendance' }} title="Attendance setup" related={[{ to: '/hr/leave/setup', label: 'Working days and holidays' }]} />
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data && (
        <section className="form hr-setup" aria-labelledby="attendance-rules">
          <h2 id="attendance-rules">{data.attendanceSince ? `Kept since ${formatDay(data.attendanceSince)}` : 'Not kept yet'}</h2>
          <p className="muted small">It keeps when someone came in and left, and nothing about where from. They, their managers and HR see it. Tell people before you switch it on.</p>
          <form
            className="noteform"
            key={JSON.stringify(data)}
            onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              void run(() => api('/hr/settings', { method: 'PATCH', body: { attendanceSince: form.get('since') || null, selfCheckIn: form.has('self'), graceMinutes: Number(form.get('grace')), fullDayMinutes: Math.round(Number(form.get('full')) * 60) } }))
            }}
          >
            <div className="leave-fields">
              <label>
                Keep attendance from
                <input name="since" type="date" defaultValue={data.attendanceSince ?? ''} min="2000-01-01" />
                <span className="hint">Days before it are never absences. Empty switches it off; what’s kept stays.{!data.attendanceSince && ` Today is ${formatDay(todayText())}.`}</span>
              </label>
              <label>
                Late after, minutes
                <input name="grace" type="number" min={0} max={240} required defaultValue={data.graceMinutes} />
                <span className="hint">Counted from the start of the day in their calendar.</span>
              </label>
              <label>
                A full day, hours
                <input name="full" type="number" min={0.5} max={16} step={0.25} required defaultValue={data.fullDayMinutes / 60} />
                <span className="hint">From coming in to leaving, breaks included. Less is a short day.</span>
              </label>
            </div>
            <label className="check">
              <input type="checkbox" name="self" defaultChecked={data.selfCheckIn} /> People check in and out here
            </label>
            <div className="row">
              <button type="submit" disabled={busy}>
                Save
              </button>
            </div>
            <ErrorLine>{failed}</ErrorLine>
          </form>
        </section>
      )}
      <section className="form hr-setup" aria-labelledby="attendance-import">
        <h2 id="attendance-import">From a file</h2>
        <CsvImport
          path="/hr/attendance/import"
          columns={['employee', 'day', 'in', 'out']}
          template="flowdesk-attendance-template.csv"
          about="What a door or fingerprint system exports, one line for each person and day: their number or work email, the day as 2026-12-31, and times as 09:30. Leave out empty when nobody recorded it. A day in the file replaces what’s here."
          noun={['day', 'days']}
        />
      </section>
    </section>
  )
}
