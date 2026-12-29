import { useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { api, ApiError } from '../api'
import { daysText, spanText, type LeaveSpan } from '../leave'
import { Logo } from '../Logo'

interface Closed {
  state: 'invalid' | 'expired' | 'decided'
  message: string
}
interface Open {
  state: 'open'
  decision: 'approve' | 'decline'
  approver: string
  request: LeaveSpan & { number: string; name: string; type: string; days: number; alsoAway: string[] }
}
interface Done {
  state: 'done'
  decision: 'approve' | 'decline'
  number: string
}
const HEADING = { invalid: 'This link isn’t valid', expired: 'This link has expired', decided: 'Already decided' }

/** Where the buttons in an email about leave lead: one decision to confirm. No sign-in. */
export default function EmailLeave() {
  const { token = '' } = useParams()
  const [view, setView] = useState<Open | Closed | Done | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = `/leave-links/${encodeURIComponent(token)}`

  useEffect(() => {
    api<Open | Closed>(path)
      .then(setView)
      .catch((e) => {
        if (e instanceof ApiError && (e.status === 400 || e.status === 404)) setView({ state: 'invalid', message: 'Open your team’s leave in FlowDesk instead.' })
        else setError(e instanceof ApiError && e.status === 429 ? e.message : 'FlowDesk can’t be reached right now. Nothing was decided: reload the page in a minute.')
      })
  }, [path])

  async function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const note = String(new FormData(event.currentTarget).get('note') ?? '').trim()
    setBusy(true)
    setError('')
    try {
      setView(await api<Done>(path, { body: { note } }))
    } catch (e) {
      const now = e instanceof ApiError && [404, 409, 410].includes(e.status) ? await api<Open | Closed>(path).catch(() => null) : null
      if (now && now.state !== 'open') setView(now)
      else setError(e instanceof ApiError ? e.message : 'Couldn’t reach FlowDesk. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const signIn = <a href="/people/leave/team">sign in and open the team’s leave</a>

  return (
    <main className="email-approval">
      <Logo size={28} />
      {!view && !error && <p className="muted">Loading…</p>}
      {view && view.state !== 'open' && view.state !== 'done' && (
        <section role="status">
          <h1>{HEADING[view.state]}</h1>
          <p>{view.message}</p>
          <p>You can {signIn}.</p>
        </section>
      )}
      {view?.state === 'done' && (
        <section role="status">
          <h1>{view.decision === 'approve' ? 'Leave approved' : 'Leave declined'}</h1>
          <p>Your answer to {view.number} is saved, and they’ll be told. You can close this page.</p>
        </section>
      )}
      {view?.state === 'open' && (
        <form onSubmit={decide}>
          <h1>{view.decision === 'approve' ? 'Approve this leave?' : 'Decline this leave?'}</h1>
          <h2>{view.request.name}</h2>
          <dl>
            <dt>Days</dt>
            <dd>{spanText(view.request)}</dd>
            <dt>Working days</dt>
            <dd>{daysText(view.request.days)}</dd>
            <dt>Type</dt>
            <dd>{view.request.type}</dd>
            {view.request.alsoAway.length > 0 && (
              <>
                <dt>Also away then</dt>
                <dd>{view.request.alsoAway.join(', ')}</dd>
              </>
            )}
          </dl>
          <label>
            {view.decision === 'decline' ? 'Why are you declining it?' : 'Note (optional)'}
            <textarea name="note" rows={3} maxLength={2000} required={view.decision === 'decline'} minLength={view.decision === 'decline' ? 3 : undefined} />
            <span className="hint">They and HR see this.</span>
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="submit" className={view.decision === 'decline' ? 'danger' : undefined} disabled={busy}>
              {view.decision === 'approve' ? 'Approve leave' : 'Decline leave'}
            </button>
          </div>
          <p className="muted">
            Answering as {view.approver}. Nothing is decided until you choose the button. To do something else, {signIn}.
          </p>
        </form>
      )}
      {!view && error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </main>
  )
}
