import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, type User } from './api'

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)

  useEffect(() => {
    api<User>('/me')
      .then(setUser)
      .catch(() => setUser(null))
  }, [])

  if (user === undefined) return <main className="center">Loading…</main>
  if (!user) return <SignIn onSignedIn={setUser} />

  return (
    <main className="shell">
      <header>
        <strong>ITSM</strong>
        <span>
          {user.name} · {user.roles.join(', ')}
        </span>
        <button onClick={() => api('/auth/sign-out', { method: 'POST' }).then(() => setUser(null))}>Sign out</button>
      </header>
      <p>Signed in. Ticket screens arrive with ITSM-5.</p>
    </main>
  )
}

function SignIn({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      onSignedIn(await api<User>('/auth/sign-in', { body: { email: form.get('email'), password: form.get('password') } }))
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? 'Wrong email or password.' : 'Could not sign in. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="center">
      <form className="card" onSubmit={submit}>
        <h1>Sign in to ITSM</h1>
        <label>
          Email
          <input name="email" type="email" autoComplete="username" required autoFocus />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  )
}
