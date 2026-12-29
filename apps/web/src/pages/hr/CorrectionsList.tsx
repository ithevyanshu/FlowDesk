import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api, formatDate } from '../../api'
import type { Correction } from '../../hr'
import { RecordHeader } from '../../Record'
import { ErrorLine, useRun } from '../../RecordParts'

const VIEWS = [
  { state: 'open', label: 'To look at', empty: 'Nothing to correct.' },
  { state: 'done', label: 'Corrected', empty: 'None yet.' },
  { state: 'declined', label: 'Not changed', empty: 'None yet.' },
] as const

/** What employees say is wrong in their records, for HR to change or turn down. */
export default function CorrectionsList() {
  const [view, setView] = useState<(typeof VIEWS)[number]>(VIEWS[0])
  const [items, setItems] = useState<Correction[] | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api<Correction[]>(`/hr/corrections?state=${view.state}`)
      .then((all) => (setError(''), setItems(all)))
      .catch(() => setError('Could not load the corrections'))
  }, [view])
  useEffect(load, [load])
  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/hr', label: 'HR home' }} title="Corrections" meta="Change the employee’s record first, then mark the correction done." />
      <div className="filters">
        <div className="tabs" role="group" aria-label="Which corrections">
          {VIEWS.map((v) => (
            <button key={v.state} type="button" aria-pressed={v === view} className={v === view ? 'tab active' : 'tab'} onClick={() => (setItems(null), setView(v))}>
              {v.label}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {!items && !error && <p className="muted">Loading…</p>}
      {items?.length === 0 && <p className="empty">{view.empty}</p>}
      {items && items.length > 0 && (
        <ul className="corrections">
          {items.map((c) => (
            <li key={c.id}>
              <p>
                <Link to={`/hr/people/${c.employee.number}`}>{c.employee.name}</Link> <span className="muted small">{formatDate(c.createdAt)}</span>
              </p>
              <p className="prewrap">{c.message}</p>
              {c.state === 'open' ? (
                <Answer correction={c} onDone={load} />
              ) : (
                <p className="muted small">
                  {c.decidedBy ?? 'Someone'} answered{c.reply ? `: ${c.reply}` : ' without a note.'}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Answer({ correction, onDone }: { correction: Correction; onDone: () => void }) {
  const { busy, error, run } = useRun(onDone)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const state = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? 'done'
        const reply = String(new FormData(e.currentTarget).get('reply') ?? '')
        void run(() => api(`/hr/corrections/${correction.id}`, { method: 'PATCH', body: { state, reply } }))
      }}
    >
      <label>
        Answer
        <input name="reply" maxLength={2000} />
        <span className="hint">They see it. Needed only if you don’t make the change.</span>
      </label>
      <div className="row">
        <button type="submit" value="done" disabled={busy}>
          Mark done
        </button>
        <button type="submit" value="declined" className="secondary" disabled={busy}>
          Don’t change it
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}
