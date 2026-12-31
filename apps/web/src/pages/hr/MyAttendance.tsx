import { useRef, useState, type FormEvent } from 'react'
import { api } from '../../api'
import { DayTable, MonthPicker, Totals, type Correction, type DayRow, type Summary } from '../../attendance'
import { formatDay, useHrMe, useHrHome } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'

type Mine = { on: false } | { on: true; month: string; selfCheckIn: boolean; next: 'in' | 'out' | null; since: string | null; until: string | null; days: DayRow[]; summary: Summary; corrections: Correction[] }
const ANSWER = { pending: 'Waiting for an answer', approved: 'Corrected', declined: 'Not changed' }

/** Checking in and out, a month at a time, and asking for a day to be corrected. */
export default function MyAttendance() {
  const home = useHrHome()
  const me = useHrMe()
  const thisMonth = todayText().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const { data, error, reload } = useLoad<Mine>(`/hr/attendance/mine?month=${month}`)
  const check = useRun(reload)
  const [picked, setPicked] = useState<DayRow | null>(null)
  const form = useRef<HTMLElement>(null)
  return (
    <section className="narrow-wide">
      <RecordHeader back={home} title="My attendance" related={me?.hr || me?.team ? [{ to: '/hr/attendance/team', label: 'Team attendance' }] : []} />
      {error && <p className="empty">{error}</p>}
      {!data && !error && <Loading />}
      {data && !data.on && <p className="empty">Attendance isn’t kept here.</p>}
      {data?.on && (
        <>
          {data.selfCheckIn && (
            <div className="check-in">
              <p>{data.next === 'out' ? `You checked in at ${data.since}.` : data.next === 'in' ? 'You haven’t checked in today.' : `You worked from ${data.since} to ${data.until} today.`}</p>
              {data.next && (
                <button type="button" disabled={check.busy} onClick={() => void check.run(() => api('/hr/attendance/check', { body: { action: data.next } }))}>
                  {data.next === 'in' ? 'Check in' : 'Check out'}
                </button>
              )}
              <ErrorLine>{check.error}</ErrorLine>
            </div>
          )}
          <MonthPicker month={month} last={thisMonth} onChange={(m) => (setPicked(null), setMonth(m))} />
          <Totals of={data.summary} />
          {picked && (
            <section ref={form} aria-label="Ask for a correction">
              <AskCorrection key={picked.day} day={picked} onDone={() => (setPicked(null), reload())} onCancel={() => setPicked(null)} />
            </section>
          )}
          <DayTable days={data.days} action="Correct" onPick={(d) => (setPicked(d), requestAnimationFrame(() => form.current?.scrollIntoView({ block: 'center' })))} />
          {data.corrections.length > 0 && (
            <>
              <h2>Corrections I asked for</h2>
              <ul className="link-list">
                {data.corrections.map((c) => (
                  <li key={c.id}>
                    <span className="link-title">
                      {formatDay(c.day)}, {c.checkIn} to {c.checkOut}{' '}
                      <span className="muted">
                        {c.reason}
                        {c.note && `. ${c.decidedBy}: ${c.note}`}
                      </span>
                    </span>
                    <span className="muted">{ANSWER[c.state]}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  )
}

function AskCorrection({ day, onDone, onCancel }: { day: DayRow; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone, 'Could not send it. Try again.')
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(() => api('/hr/attendance/corrections', { body: { day: day.day, checkIn: form.get('in'), checkOut: form.get('out'), reason: form.get('reason') } }))
      }}
    >
      <h2>Correct {formatDay(day.day)}</h2>
      <div className="leave-fields">
        <label>
          Came in
          <input name="in" type="time" required defaultValue={day.checkIn ?? ''} autoFocus />
        </label>
        <label>
          Left
          <input name="out" type="time" required defaultValue={day.checkOut ?? ''} />
          <span className="hint">Earlier than you came in means the next morning.</span>
        </label>
        <label>
          What happened
          <input name="reason" required minLength={3} maxLength={1000} />
          <span className="hint">Your manager and HR read this.</span>
        </label>
      </div>
      <div className="row">
        <button type="submit" disabled={busy}>
          Ask for the correction
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}
