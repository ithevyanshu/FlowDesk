import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router'
import { api, ApiError, isStaff, type User } from './api'
import { Logo } from './Logo'
import SignInScene from './SignInScene'
import { TopBar } from './TopBar'
import { PinnedNav } from './nav/Navigator'
import Article from './pages/Article'
import ArticleEditor from './pages/ArticleEditor'
import Dashboard from './pages/Dashboard'
import Knowledge from './pages/Knowledge'
import NewTicket from './pages/NewTicket'
import Portal from './pages/Portal'
import TicketDetail from './pages/TicketDetail'
import TicketList from './pages/TicketList'
import Approvals from './pages/Approvals'
import Catalog from './pages/Catalog'
import ChangePassword from './pages/ChangePassword'
import Routing from './pages/Routing'
import Users from './pages/Users'

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)

  useEffect(() => {
    api<User>('/me')
      .then(setUser)
      .catch(() => setUser(null))
  }, [])

  if (user === undefined)
    return (
      <main className="center">
        <span className="muted">Loading…</span>
      </main>
    )
  if (!user) return <SignIn onSignedIn={setUser} />
  if (user.passwordChangeRequired)
    return (
      <Lobby>
        <ChangePassword forced onChanged={setUser} onSignOut={() => api('/auth/sign-out', { method: 'POST' }).then(() => setUser(null))} />
      </Lobby>
    )

  return (
    <BrowserRouter>
      <div className="shell">
        <TopBar user={user} onSignedOut={() => setUser(null)} />
        <PinnedNav user={user} />
        <main className="content">
          <Routes>
            {/* Requesters land on the self-service portal; the desk on the dashboard. */}
            <Route path="/" element={isStaff(user) ? <Dashboard user={user} /> : <Portal user={user} />} />
            <Route path="/kb" element={<Knowledge user={user} />} />
            {isStaff(user) && <Route path="/kb/new" element={<ArticleEditor />} />}
            {isStaff(user) && <Route path="/kb/:slug/edit" element={<ArticleEditor />} />}
            <Route path="/kb/:slug" element={<Article />} />
            <Route path="/tickets" element={<TicketList user={user} />} />
            <Route path="/tickets/new" element={<NewTicket user={user} />} />
            <Route path="/tickets/:ref" element={<TicketDetail user={user} />} />
            {user.roles.includes('admin') && <Route path="/users" element={<Users me={user} />} />}
            {user.roles.includes('admin') && <Route path="/routing" element={<Routing />} />}
            {user.roles.includes('admin') && <Route path="/catalog" element={<Catalog />} />}
            {user.roles.includes('approver') && <Route path="/approvals" element={<Approvals />} />}
            <Route
              path="/account/password"
              element={
                <section className="narrow">
                  <h1>Change password</h1>
                  <ChangePassword onChanged={setUser} />
                </section>
              }
            />
            <Route path="*" element={<p>Page not found</p>} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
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
      setError(
        e instanceof ApiError && e.status === 401
          ? 'Wrong email or password.'
          : e instanceof ApiError && e.status === 429
            ? 'Too many attempts. Wait a minute, then try again.'
            : 'Could not sign in. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Lobby>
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
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="muted small">Forgot your password? Your IT admin can reset it.</p>
      </form>
    </Lobby>
  )
}

/** The way in: the flow scene with the headline, and the form on its own panel. */
function Lobby({ children }: { children: ReactNode }) {
  return (
    <div className="lobby">
      <section className="scene">
        <SignInScene />
        <div className="scene-brand">
          <Logo size={32} />
        </div>
        <div className="scene-copy">
          <p className="scene-headline">
            Every request,
            <br />
            on its way.
          </p>
          <p className="scene-sub">Report a problem, ask for something, and follow it through to done. Your IT service desk.</p>
        </div>
      </section>
      <main className="lobby-panel">{children}</main>
    </div>
  )
}

