import { useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { api, ApiError } from '../api'
import { Logo } from '../Logo'

interface Closed {
  state: 'invalid' | 'expired' | 'decided'
  message: string
  number?: string
}
interface Open {
  state: 'open'
  decision: 'approve' | 'reject'
  approver: string
  expiresAt: string
  request: {
    number: string
    title: string
    description: string | null
    priority: string
    item: string | null
    requester: string
    workspace: string
    step: number
    steps: number
    answers: { label: string; value: string }[]
  }
}
interface Done {
  state: 'done'
  decision: 'approve' | 'reject'
  number: string
}

const HEADING = { invalid: 'This link isn’t valid', expired: 'This link has expired', decided: 'Already decided' }

/** Where the buttons in an approval email lead: the request, and one decision to confirm. No sign-in. */
export default function EmailApproval() {
  const { token = '' } = useParams()
  const [view, setView] = useState<Open | Closed | Done | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = `/approval-links/${encodeURIComponent(token)}`

  useEffect(() => {
    api<Open | Closed>(path)
      .then(setView)
      .catch((e) => {
        if (e instanceof ApiError && (e.status === 400 || e.status === 404)) setView({ state: 'invalid', message: 'Open the request in FlowDesk instead.' })
        else setError(e instanceof ApiError && e.status === 429 ? e.message : 'FlowDesk can’t be reached right now. Nothing was decided: reload the page in a minute.')
      })
  }, [path])

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const comment = String(new FormData(event.currentTarget).get('comment') ?? '').trim()
    setBusy(true)
    setError('')
    try {
      setView(await api<Done>(path, { body: comment ? { comment } : {} }))
    } catch (e) {
      // Decided or expired since the page opened: show why.
      const now = e instanceof ApiError && [404, 409, 410].includes(e.status) ? await api<Open | Closed>(path).catch(() => null) : null
      if (now && now.state !== 'open') setView(now)
      else setError(e instanceof ApiError ? e.message : 'Couldn’t reach FlowDesk. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const signIn = (number?: string) => <a href={number ? `/tickets/${number}` : '/'}>{number ? `Sign in and open ${number}` : 'Sign in to FlowDesk'}</a>

  return (
    <main className="email-approval">
      <Logo size={28} />
      {!view && !error && <p className="muted">Loading…</p>}
      {view && view.state !== 'open' && view.state !== 'done' && (
        <section role="status">
          <h1>{HEADING[view.state]}</h1>
          <p>{view.message}</p>
          <p>{signIn(view.number)}</p>
        </section>
      )}
      {view?.state === 'done' && (
        <section role="status">
          <h1>{view.decision === 'approve' ? 'Approved' : 'Rejected'}</h1>
          <p>Your decision on {view.number} is saved, and the people involved will be told. You can close this page.</p>
          <p>{signIn(view.number)}</p>
        </section>
      )}
      {view?.state === 'open' && (
        <form onSubmit={confirm}>
          <p className="muted">
            {view.request.workspace}
            {view.request.steps > 1 && `, approval ${view.request.step} of ${view.request.steps}`}
          </p>
          <h1>{view.decision === 'approve' ? 'Approve this request?' : 'Reject this request?'}</h1>
          <h2>{view.request.title}</h2>
          <dl>
            <dt>Request</dt>
            <dd>{view.request.number}</dd>
            <dt>Asked by</dt>
            <dd>{view.request.requester}</dd>
            {view.request.item && (
              <>
                <dt>Item</dt>
                <dd>{view.request.item}</dd>
              </>
            )}
            {view.request.answers.map((a) => (
              <div key={a.label}>
                <dt>{a.label}</dt>
                <dd>{a.value}</dd>
              </div>
            ))}
          </dl>
          {view.request.description && <p className="description">{view.request.description}</p>}
          <label>
            {view.decision === 'reject' ? 'Why are you rejecting it?' : 'Comment (optional)'}
            <textarea name="comment" rows={3} maxLength={2000} required={view.decision === 'reject'} />
            {view.decision === 'reject' && <span className="hint">{view.request.requester} will see this.</span>}
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="submit" className={view.decision === 'reject' ? 'danger' : undefined} disabled={busy}>
              {view.decision === 'approve' ? 'Approve request' : 'Reject request'}
            </button>
          </div>
          <p className="muted">
            Deciding as {view.approver}. Nothing is decided until you choose the button. To do something else, {signIn(view.request.number)}.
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
