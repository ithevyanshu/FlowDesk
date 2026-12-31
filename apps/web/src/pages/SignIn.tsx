import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api, ApiError, type User } from '../api'
import { ErrorLine } from '../RecordParts'

const problem = (e: unknown, wrong: string, fallback: string) =>
  e instanceof ApiError && e.status === 401 ? wrong : e instanceof ApiError && e.status === 429 ? 'Too many attempts. Wait a minute, then try again.' : e instanceof ApiError && [400, 403, 409, 503].includes(e.status) ? e.message : fallback

/** Email and password, then a code for those with two-step sign-in. */
export function SignIn({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<'password' | 'code' | 'recovery'>('password')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const answer =
        step === 'password'
          ? await api<User | { twoStep: true }>('/auth/sign-in', { body: { email: form.get('email'), password: form.get('password') } })
          : await api<User>('/auth/two-step', { body: { code: form.get('code') } })
      if ('twoStep' in answer) return setStep('code')
      // From the sign-in page to the desk, or to the page they came for.
      if (window.location.pathname === '/sign-in') {
        const to = new URLSearchParams(window.location.search).get('to') ?? '/'
        // Pages here only: an address starting // or /\\ is another site's.
        window.history.replaceState(null, '', /^\/(?![/\\])/.test(to) ? to : '/')
      }
      onSignedIn(answer)
    } catch (e) {
      setError(problem(e, step === 'password' ? 'Wrong email or password.' : 'That code isn’t right. Try the next one. After five wrong codes, wait 15 minutes.', 'Could not sign in. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  if (step !== 'password')
    return (
      <form className="card" onSubmit={submit} key={step}>
        <h1>{step === 'code' ? 'Enter your code' : 'Use a recovery code'}</h1>
        <p className="muted">{step === 'code' ? 'Open your authenticator app and type the 6 digits it shows for FlowDesk.' : 'Type one of the codes you kept when you set up two-step sign-in. Each works once.'}</p>
        <label>
          {step === 'code' ? 'Code' : 'Recovery code'}
          {step === 'code' ? (
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" title="6 digits" required autoFocus />
          ) : (
            <input name="code" autoComplete="off" spellCheck={false} minLength={6} maxLength={40} required autoFocus />
          )}
        </label>
        <ErrorLine>{error}</ErrorLine>
        <button type="submit" disabled={busy}>
          {busy ? 'Checking…' : 'Sign in'}
        </button>
        <p className="muted small">
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setError('')
              setStep(step === 'code' ? 'recovery' : 'code')
            }}
          >
            {step === 'code' ? 'Lost your phone? Use a recovery code' : 'Use the app instead'}
          </button>
        </p>
        {step === 'recovery' && <p className="muted small">No codes left? An admin can reset two-step sign-in for you.</p>}
      </form>
    )

  return (
    <form className="card" onSubmit={submit}>
      <h1>Sign in</h1>
      <label>
        Email
        <input name="email" type="email" autoComplete="username" required autoFocus />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      <p className="muted small">
        <Link to="/forgot-password">Forgot your password?</Link>
      </p>
      <p className="muted small">
        New here? <Link to="/sign-up">Create a workspace</Link> or go <Link to="/">back to the homepage</Link>.
      </p>
    </form>
  )
}

/** Asks for a link by email. The answer never says whether the address has an account. */
export function ForgotPassword() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sentTo, setSentTo] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const email = String(new FormData(event.currentTarget).get('email'))
    setBusy(true)
    setError('')
    try {
      await api('/auth/forgot-password', { body: { email } })
      setSentTo(email)
    } catch (e) {
      setError(problem(e, '', 'Could not ask for a link. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  if (sentTo)
    return (
      <div className="card" role="status">
        <h1>Check your inbox</h1>
        <p>If {sentTo} has an account, a link to choose a new password is on its way. It works once, for a day.</p>
        <p className="muted small">Nothing after a few minutes? Look in your spam folder, or ask your IT admin to reset it.</p>
        <Link to="/sign-in" className="button secondary">
          Back to sign in
        </Link>
      </div>
    )
  return (
    <form className="card" onSubmit={submit}>
      <h1>Forgot your password?</h1>
      <p className="muted">We’ll email you a link to choose a new one.</p>
      <label>
        Email
        <input name="email" type="email" autoComplete="username" required autoFocus />
      </label>
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Sending…' : 'Email me a link'}
      </button>
      <p className="muted small">
        <Link to="/sign-in">Back to sign in</Link>
      </p>
    </form>
  )
}

/** The key in the link's address, which is then taken out of the address bar and the browser's history. */
function useLinkToken() {
  const [token] = useState(() => new URLSearchParams(window.location.search).get('token') ?? '')
  useEffect(() => window.history.replaceState(null, '', window.location.pathname), [])
  return token
}

/** Opened from an email: a new password for an account, or the first one of a new workspace. */
export function ChoosePassword({ why }: { why: 'reset' | 'sign-up' }) {
  const token = useLinkToken()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const password = String(form.get('new'))
    setError('')
    if (password !== form.get('confirm')) return setError('The two passwords are different.')
    setBusy(true)
    try {
      await api(why === 'reset' ? '/auth/reset-password' : '/signup/confirm', { body: { token, password } })
      // A new workspace signs its admin in; the app starts afresh as them.
      if (why === 'sign-up') return window.location.replace('/')
      setDone(true)
    } catch (e) {
      setError(problem(e, '', 'Could not save the password. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  // Someone else may be signed in on this browser: then /sign-in would open their account.
  const signIn = () => void api('/auth/sign-out', { method: 'POST' }).catch(() => {}).then(() => window.location.assign('/sign-in'))

  if (done)
    return (
      <div className="card" role="status">
        <h1>Password changed</h1>
        <p>You were signed out everywhere. Sign in with the new one.</p>
        <button type="button" onClick={signIn}>
          Sign in
        </button>
      </div>
    )
  if (!token)
    return (
      <div className="card">
        <h1>This link isn’t complete</h1>
        <p>Open it from the email again, or copy the whole address.</p>
        <a href={why === 'reset' ? '/forgot-password' : '/sign-up'}>{why === 'reset' ? 'Ask for a new link' : 'Sign up again'}</a>
      </div>
    )
  return (
    <form className="card" onSubmit={submit}>
      <h1>{why === 'reset' ? 'Choose a new password' : 'Choose a password'}</h1>
      {why === 'sign-up' && <p className="muted">It’s the last step: your workspace is made, and you’re its admin.</p>}
      <label>
        Password
        <input name="new" type="password" autoComplete="new-password" required minLength={12} maxLength={128} autoFocus />
        <span className="hint">At least 12 characters. A few unrelated words make a strong one.</span>
      </label>
      <label>
        The same again
        <input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
      </label>
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : why === 'reset' ? 'Change password' : 'Create workspace'}
      </button>
      {error && why === 'reset' && (
        <p className="small">
          <a href="/forgot-password">Ask for a new link</a>
        </p>
      )}
    </form>
  )
}
