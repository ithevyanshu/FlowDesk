import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Timer } from 'lucide-react'
import { api } from './api'
import { ErrorLine, useRun } from './RecordParts'
import { dayKey, duration, recordPath, showDay, type RecordTime, type TimeEntry } from './time'

const QUICK = [
  { minutes: 15, label: '+15 min' },
  { minutes: 30, label: '+30 min' },
  { minutes: 60, label: '+1 h' },
]

/** How long a timer has run, ticking. It runs on the server, so closing the page doesn't stop it. */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])
  const s = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  return (
    <span className="elapsed" role="timer" aria-label="Time on the timer">
      {Math.floor(s / 3600)}:{two(Math.floor(s / 60) % 60)}:{two(s % 60)}
    </span>
  )
}

/** The boxes of one entry: new, or being corrected. */
function EntryFields({ entry }: { entry?: TimeEntry }) {
  const [today] = useState(() => dayKey(new Date()))
  return (
    <>
      <div className="time-fields">
        <label>
          Minutes
          <input name="minutes" type="number" min={1} max={1440} required defaultValue={entry?.minutes} autoFocus={!!entry} />
        </label>
        <label>
          Date
          <input name="workDate" type="date" required max={today} defaultValue={entry?.workDate ?? today} />
        </label>
        <label className="time-note">
          Note (optional)
          <input name="note" maxLength={1000} defaultValue={entry?.note} />
        </label>
      </div>
      <label className="check">
        <input name="billable" type="checkbox" defaultChecked={entry?.billable} />
        Billable
      </label>
    </>
  )
}
const read = (form: FormData) => ({
  minutes: Number(form.get('minutes')),
  workDate: String(form.get('workDate')),
  note: String(form.get('note')).trim(),
  billable: form.has('billable'),
})

/** Time spent on a ticket or subtask: quick amounts, a form, a timer, and everything logged so far. For the desk only. */
export function TimeLog({ number, version, onLogged }: { number: string; version?: number; onLogged?: () => void }) {
  const [time, setTime] = useState<RecordTime | null>(null)
  const [own, setOwn] = useState(0)
  const [editing, setEditing] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const { busy, error, run } = useRun(() => {
    setEditing(null)
    setOwn((n) => n + 1)
    onLogged?.()
  }, 'Could not save the time. Try again.')
  const path = `/time/records/${number}`

  useEffect(() => {
    let current = true
    api<RecordTime>(path)
      .then((t) => current && (setTime(t), setFailed(false)))
      .catch(() => current && setFailed(true))
    return () => {
      current = false
    }
  }, [path, version, own])

  if (failed) return <p className="error">Could not load the time logged. Reload the page.</p>
  if (!time) return null
  if (!time.canLog && !time.entries.length) return null
  const { timer } = time
  const here = timer?.record === number

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    if (await run(() => api(path, { body: read(new FormData(form)) }))) form.reset()
  }

  return (
    <section className="time-log" aria-labelledby="time-title">
      <div className="related-list-head">
        <h2 id="time-title">Time</h2>
        <span>
          <strong>{duration(time.total)}</strong>
          {time.subtasks > 0 && <span className="muted"> ({duration(time.subtasks)} on subtasks)</span>}
        </span>
      </div>
      {time.required && !time.total && <p className="muted small">This workspace asks for time before a ticket is resolved.</p>}
      {time.canLog && (
        <>
          <div className="time-quick">
            {QUICK.map((q) => (
              <button key={q.minutes} type="button" className="secondary small" disabled={busy} onClick={() => void run(() => api(path, { body: { minutes: q.minutes, workDate: dayKey(new Date()) } }))}>
                {q.label}
              </button>
            ))}
            {!timer && (
              <button type="button" className="secondary small" disabled={busy} onClick={() => void run(() => api('/time/timer', { body: { record: number } }))}>
                <Timer size={14} strokeWidth={1.5} aria-hidden="true" /> Start timer
              </button>
            )}
            {timer && (
              <span className="timer-running">
                <Elapsed since={timer.startedAt} />
                {here ? (
                  <>
                    <button type="button" className="small" disabled={busy} onClick={() => void run(() => api('/time/timer/stop', { body: { workDate: dayKey(new Date()) } }))}>
                      Stop and log
                    </button>
                    <button type="button" className="link" disabled={busy} onClick={() => void run(() => api('/time/timer', { method: 'DELETE' }))}>
                      Discard
                    </button>
                  </>
                ) : (
                  <span className="muted small">
                    Your timer is on <Link to={recordPath(timer.record)}>{timer.record}</Link>
                  </span>
                )}
              </span>
            )}
          </div>
          <form className="time-form" onSubmit={(e) => void submit(e)}>
            <EntryFields />
            <button type="submit" className="secondary" disabled={busy}>
              Log time
            </button>
          </form>
        </>
      )}
      <ErrorLine>{error}</ErrorLine>
      {time.entries.length > 0 && (
        <ul className="time-entries">
          {time.entries.map((e) =>
            editing === e.id ? (
              <li key={e.id}>
                <form
                  className="time-form"
                  onSubmit={(event) => {
                    event.preventDefault()
                    const body = read(new FormData(event.currentTarget))
                    void run(() => api(`/time/entries/${e.id}`, { method: 'PATCH', body }))
                  }}
                >
                  <EntryFields entry={e} />
                  <div className="row">
                    <button type="submit" disabled={busy}>
                      Save
                    </button>
                    <button type="button" className="secondary" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              </li>
            ) : (
              <li key={e.id}>
                <span>
                  <strong>{duration(e.minutes)}</strong> {e.person.name}, {showDay(e.workDate)}
                  {e.subtask && (
                    <>
                      {' '}
                      on <Link to={`/subtasks/${e.subtask}`}>{e.subtask}</Link>
                    </>
                  )}
                  {e.billable && <span className="tag">Billable</span>}
                  {e.note && <span className="muted"> {e.note}</span>}
                </span>
                {e.canEdit && (
                  <span className="row">
                    <button type="button" className="link" disabled={busy} onClick={() => setEditing(e.id)} aria-label={`Edit ${duration(e.minutes)} by ${e.person.name}`}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="link"
                      disabled={busy}
                      onClick={() => void run(() => api(`/time/entries/${e.id}`, { method: 'DELETE' }))}
                      aria-label={`Delete ${duration(e.minutes)} by ${e.person.name}`}
                    >
                      Delete
                    </button>
                  </span>
                )}
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  )
}
