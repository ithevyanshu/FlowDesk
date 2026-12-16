import { useEffect, useState, type FormEvent } from 'react'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes } from 'react-router'
import { api, ApiError, type User } from './api'
import { Moon, Sun } from 'lucide-react'
import { Logo } from './Logo'
import { applyTheme, currentTheme, watchSystemTheme, type Theme } from './theme'
import NewTicket from './pages/NewTicket'
import TicketDetail from './pages/TicketDetail'
import TicketList from './pages/TicketList'
import Routing from './pages/Routing'
import Users from './pages/Users'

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
    <BrowserRouter>
      <div className="shell">
        <header className="topbar">
          <Link to="/tickets" className="brand" aria-label="FlowDesk home">
            <Logo />
          </Link>
          <nav>
            <NavLink to="/tickets" end>
              Tickets
            </NavLink>
            <NavLink to="/tickets/new">New ticket</NavLink>
            {user.roles.includes('admin') && <NavLink to="/users">Users</NavLink>}
            {user.roles.includes('admin') && <NavLink to="/routing">Groups</NavLink>}
          </nav>
          <span className="who">{user.name}</span>
          <div className="actions-right">
            <ThemeToggle />
            <button className="secondary" onClick={() => api('/auth/sign-out', { method: 'POST' }).then(() => setUser(null))}>
              Sign out
            </button>
          </div>
        </header>
        <main className="content">
          <Routes>
            <Route path="/" element={<Navigate to="/tickets" replace />} />
            <Route path="/tickets" element={<TicketList user={user} />} />
            <Route path="/tickets/new" element={<NewTicket user={user} />} />
            <Route path="/tickets/:ref" element={<TicketDetail user={user} />} />
            {user.roles.includes('admin') && <Route path="/users" element={<Users me={user} />} />}
            {user.roles.includes('admin') && <Route path="/routing" element={<Routing />} />}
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
      setError(e instanceof ApiError && e.status === 401 ? 'Wrong email or password.' : 'Could not sign in. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="center">
      <form className="card" onSubmit={submit}>
        <Logo size={36} />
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
      </form>
    </main>
  )
}

function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(currentTheme)
  useEffect(() => watchSystemTheme(setTheme), [])
  const next: Theme = theme === 'dark' ? 'light' : 'dark'
  return (
    <button
      className="secondary icon"
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
      onClick={() => {
        applyTheme(next)
        setTheme(next)
      }}
    >
      {theme === 'dark' ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}
    </button>
  )
}
