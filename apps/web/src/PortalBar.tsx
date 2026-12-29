import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { api, can, isCustomer, isSales, isStaff, type User } from './api'
import { brandLabel, HeaderBrand, useBrand } from './brand'
import { AccountMenu } from './TopBar'
import { applyTheme, currentTheme, watchSystemTheme, type Theme } from './theme'

/**
 * The self-service portal's own bar: a few plain destinations for people who raise
 * tickets, not the desk's module menus. Staff who open the portal get a way back.
 */
export function PortalBar({ user, onSignedOut, onChanged }: { user: User; onSignedOut: () => void; onChanged: (user: User) => void }) {
  const location = useLocation()
  const { org } = useBrand()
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
  const home = '/portal'
  const links = [
    { to: home, label: 'Home', end: true },
    ...(can(user, 'incidents', 'create') ? [{ to: '/portal/report', label: 'Report an incident' }] : []),
    ...(can(user, 'requests', 'create') ? [{ to: '/portal/request', label: 'Request something' }] : []),
    { to: '/portal/tickets', label: isCustomer(user) ? 'Tickets' : 'My tickets' },
    ...(can(user, 'services', 'read') ? [{ to: '/portal/status', label: 'Service status' }] : []),
    ...(can(user, 'knowledge', 'read') ? [{ to: '/portal/kb', label: 'Help articles' }] : []),
    ...(user.hrEnabled ? [{ to: '/people', label: 'People' }] : []),
    ...(user.roles.includes('approver') ? [{ to: '/portal/approvals', label: 'Approvals' }] : []),
  ]

  return (
    <header className="portalbar" ref={bar}>
      <Link to={home} className="brand" aria-label={`${brandLabel(org)} portal home`}>
        <HeaderBrand />
        <span className="portal-tag">Portal</span>
      </Link>
      <nav className="portal-nav" aria-label="Portal">
        {links.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end}>
            {l.label}
          </NavLink>
        ))}
        {(staff || isSales(user)) && (
          <Link to="/" className="portal-back">
            {staff ? 'Back to the desk' : 'Back to sales'}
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
