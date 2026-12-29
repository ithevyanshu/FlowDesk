import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { ExternalLink } from 'lucide-react'
import { api, isCustomer, isStaff, type User } from './api'
import { brandLabel, HeaderBrand, useBrand } from './brand'
import { getHomepage } from './dashboards'
import { useTab } from './nav/addresses'
import { AccountMenu } from './TopBar'
import { applyTheme, currentTheme, watchSystemTheme, type Theme } from './theme'

export interface BarLink {
  to: string
  label: string
  /** Only when this is the page itself, not one under it. */
  end?: boolean
}

/** The bar of a part of FlowDesk that has its own few destinations, instead of the desk's module menus. */
export function SectionBar({ user, name, home, links, away = [], children, onSignedOut, onChanged }: { user: User; name: string; home: string; links: BarLink[]; away?: BarLink[]; children?: ReactNode; onSignedOut: () => void; onChanged: (user: User) => void }) {
  const location = useLocation()
  const tab = useTab()
  /** Marks a link that opens another portal, which gets a tab of its own. */
  const mark = (to: string) => tab(to).target && <ExternalLink size={14} strokeWidth={1.5} role="img" aria-label="opens in a new tab" className="new-tab" />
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

  return (
    <header className="portalbar" ref={bar}>
      {/* The logo leads to the homepage someone chose, as it does at the desk. Staff are in a portal beside the desk: there, it's the portal's home. */}
      <Link to={!isStaff(user) && !isCustomer(user) && getHomepage() ? '/' : home} className="brand" aria-label={`${brandLabel(org)} ${name} home`}>
        <HeaderBrand />
        <span className="portal-tag">{name}</span>
      </Link>
      <nav className="portal-nav" aria-label={name}>
        {links.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end} {...tab(l.to)}>
            {l.label}
            {mark(l.to)}
          </NavLink>
        ))}
        {away.map((l) => (
          <Link key={l.to} to={l.to} className="portal-back" {...tab(l.to)}>
            {l.label}
            {mark(l.to)}
          </Link>
        ))}
      </nav>
      {children}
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
