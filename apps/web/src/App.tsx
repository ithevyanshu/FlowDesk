import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router'
import { api, ApiError, can, isStaff, type User } from './api'
import { Logo } from './Logo'
import SignInScene from './SignInScene'
import { TopBar } from './TopBar'
import { PortalBar } from './PortalBar'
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
import Access from './pages/Access'
import CategoriesList from './pages/CategoriesList'
import CategoryForm from './pages/CategoryForm'
import GroupForm from './pages/GroupForm'
import GroupsList from './pages/GroupsList'
import UserForm from './pages/UserForm'
import UsersImport from './pages/UsersImport'
import UsersList from './pages/UsersList'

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
      <Shell user={user} setUser={setUser} />
    </BrowserRouter>
  )
}

/**
 * Two shells: the desk (module menus, dashboard) for agents, managers and admins, and the
 * self-service portal for everyone else. Staff can open the portal at /portal.
 */
function Shell({ user, setUser }: { user: User; setUser: (u: User | null) => void }) {
  const location = useLocation()
  const staff = isStaff(user)
  const portal = !staff || location.pathname === '/portal'
  const admin = user.roles.includes('admin')
  const routes = (
    <Routes>
      {/* Requesters land on the self-service portal; the desk on the dashboard. */}
      <Route path="/" element={staff ? <Dashboard user={user} /> : <Portal user={user} />} />
      <Route path="/portal" element={<Portal user={user} />} />

      {can(user, 'knowledge', 'read') && <Route path="/kb" element={<Knowledge user={user} />} />}
      {can(user, 'knowledge', 'write') && <Route path="/kb/new" element={<ArticleEditor />} />}
      {can(user, 'knowledge', 'write') && <Route path="/kb/:slug/edit" element={<ArticleEditor />} />}
      {can(user, 'knowledge', 'read') && <Route path="/kb/:slug" element={<Article />} />}

      {can(user, 'incidents', 'read') && <Route path="/incidents" element={<TicketList user={user} type="incident" />} />}
      {can(user, 'incidents', 'write') && <Route path="/incidents/new" element={<NewTicket user={user} kind="incident" />} />}
      {can(user, 'requests', 'read') && <Route path="/requests" element={<TicketList user={user} type="service_request" />} />}
      {can(user, 'requests', 'write') && <Route path="/requests/new" element={<NewTicket user={user} kind="request" />} />}
      <Route path="/tickets" element={<TicketList user={user} />} />
      <Route path="/tickets/new" element={<NewTicketRedirect />} />
      <Route path="/tickets/:ref" element={<TicketDetail user={user} />} />

      {can(user, 'users', 'read') && <Route path="/users" element={<UsersList me={user} />} />}
      {can(user, 'users', 'write') && <Route path="/users/new" element={<UserForm me={user} />} />}
      {can(user, 'users', 'write') && <Route path="/users/import" element={<UsersImport />} />}
      {can(user, 'users', 'read') && <Route path="/users/:id" element={<UserForm me={user} />} />}

      {can(user, 'groups', 'read') && <Route path="/groups" element={<GroupsList me={user} />} />}
      {can(user, 'groups', 'write') && <Route path="/groups/new" element={<GroupForm me={user} />} />}
      {can(user, 'groups', 'read') && <Route path="/groups/:id" element={<GroupForm me={user} />} />}

      {(staff || can(user, 'categories', 'write')) && <Route path="/categories" element={<CategoriesList me={user} />} />}
      {can(user, 'categories', 'write') && <Route path="/categories/new" element={<CategoryForm me={user} />} />}
      {(staff || can(user, 'categories', 'write')) && <Route path="/categories/:id" element={<CategoryForm me={user} />} />}
      <Route path="/routing" element={<Navigate to="/categories" replace />} />

      {can(user, 'catalog', 'write') && <Route path="/catalog" element={<Catalog />} />}
      {can(user, 'catalog', 'write') && <Route path="/catalog/:id" element={<Catalog />} />}

      {admin && <Route path="/access" element={<Access />} />}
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
      <Route path="*" element={<NotFound />} />
    </Routes>
  )

  if (portal) {
    return (
      <div className="shell portal-shell">
        <PortalBar user={user} onSignedOut={() => setUser(null)} onChanged={setUser} />
        <main className="content portal-content">{routes}</main>
      </div>
    )
  }
  return (
    <div className="shell">
      <TopBar user={user} onSignedOut={() => setUser(null)} onChanged={setUser} />
      <PinnedNav user={user} />
      <main className="content">{routes}</main>
    </div>
  )
}

/** Old links (/tickets/new?item=…, ?type=request) go to the form for their type. */
function NewTicketRedirect() {
  const [params] = useSearchParams()
  const request = params.get('item') || params.get('type') === 'request'
  return <Navigate to={`${request ? '/requests/new' : '/incidents/new'}${params.size ? `?${params}` : ''}`} replace />
}

function NotFound() {
  return (
    <section className="narrow">
      <h1>Page not found</h1>
      <p className="muted">
        The page doesn't exist, or your access doesn't include it. <Link to="/">Go home</Link>
      </p>
    </section>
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

