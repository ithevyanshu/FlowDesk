import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { api, can, isStaff, type User } from './api'
import { Logo } from './Logo'
import { AccountMenu } from './TopBar'
import { applyTheme, currentTheme, watchSystemTheme, type Theme } from './theme'

/**
 * The self-service portal's own bar: a few plain destinations for people who raise
 * tickets, not the desk's module menus. Staff who open the portal get a way back.
 */
export function PortalBar({ user, onSignedOut, onChanged }: { user: User; onSignedOut: () => void; onChanged: (user: User) => void }) {
  const location = useLocation()
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === location.pathname
  const bar = useRef<HTMLElement>(null)
  const [theme, setTheme] = useState<Theme>(currentTheme)
  useEffect(() => watchSystemTheme(setTheme), [])

  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => !bar.current?.contains(e.target as Node) && setOpenOn(null)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenOn(null)
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const staff = isStaff(user)
  const home = staff ? '/portal' : '/'
  const links = [
    { to: home, label: 'Home', end: true },
    ...(can(user, 'incidents', 'create') ? [{ to: '/incidents/new', label: 'Report an incident' }] : []),
    ...(can(user, 'requests', 'create') ? [{ to: '/requests/new', label: 'Request something' }] : []),
    { to: '/tickets?requester=me', label: 'My tickets' },
    ...(can(user, 'knowledge', 'read') ? [{ to: '/kb', label: 'Help articles' }] : []),
    ...(user.roles.includes('approver') ? [{ to: '/approvals', label: 'Approvals' }] : []),
  ]

  return (
    <header className="portalbar" ref={bar}>
      <Link to={home} className="brand" aria-label="FlowDesk portal home">
        <Logo />
        <span className="portal-tag">Portal</span>
      </Link>
      <nav className="portal-nav" aria-label="Portal">
        {links.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end}>
            {l.label}
          </NavLink>
        ))}
        {staff && (
          <Link to="/" className="portal-back">
            Back to the desk
          </Link>
        )}
      </nav>
      <AccountMenu
        user={user}
        open={open}
        onToggle={() => setOpenOn(open ? null : location.pathname)}
        theme={theme}
        onSwitchTheme={() => {
          const next: Theme = theme === 'dark' ? 'light' : 'dark'
          applyTheme(next)
          setTheme(next)
        }}
        onSignOut={() => api('/auth/sign-out', { method: 'POST' }).then(onSignedOut)}
        onChanged={onChanged}
      />
    </header>
  )
}
