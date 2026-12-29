import { useEffect, useRef, useState } from 'react'
import { AgentPanelToggle } from './DeskAgentPanel'
import { GlobalSearch } from './GlobalSearch'
import { Link, useLocation } from 'react-router'
import { Check, ChevronDown, House, IdCard, LayoutDashboard, KeyRound, LogOut, Menu, Moon, Plug, Sun, X } from 'lucide-react'
import { api, AVAILABILITY_LABEL, AVAILABILITY_NOTE, isCustomer, isStaff, type Availability, type User } from './api'
import { brandLabel, HeaderBrand, useBrand } from './brand'
import { ModuleSearch } from './nav/ModuleSearch'
import { NavMenus, NavPanel } from './nav/Navigator'
import { getHomepage, loadUserSettings, setHomepage } from './dashboards'
import { CurrentConfigSet } from './CurrentConfigSet'
import { useRecordVisits } from './nav/modules'
import { initNav } from './nav/navStore'
import { applyTheme, currentTheme, watchSystemTheme, type Theme } from './theme'

const ICON = { size: 16, strokeWidth: 1.5 } as const

/**
 * Wide screens: links left, logo centre, account right.
 * Narrow screens: a hamburger on the left opens the links. On every width, the account
 * menu on the right holds the person's name, availability, theme, password and sign-out.
 */
export function TopBar({ user, onSignedOut, onChanged }: { user: User; onSignedOut: () => void; onChanged: (user: User) => void }) {
  initNav(user.id)
  useRecordVisits(user)
  const location = useLocation()
  // Remember the page a menu was opened on, so it reads as closed after navigating.
  const [menu, setMenu] = useState<{ which: 'nav' | 'account'; path: string } | null>(null)
  const open = menu?.path === location.pathname ? menu.which : null
  const setOpen = (which: 'nav' | 'account' | null) => setMenu(which ? { which, path: location.pathname } : null)
  const bar = useRef<HTMLElement>(null)
  const [theme, setTheme] = useState<Theme>(currentTheme)
  useEffect(() => watchSystemTheme(setTheme), [])

  // Close menus on outside click and Escape.
  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      if (!bar.current?.contains(e.target as Node)) setMenu(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null)
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const toggle = (which: 'nav' | 'account') => setOpen(open === which ? null : which)
  const next: Theme = theme === 'dark' ? 'light' : 'dark'
  const switchTheme = () => {
    applyTheme(next)
    setTheme(next)
  }
  const signOut = () => api('/auth/sign-out', { method: 'POST' }).then(onSignedOut)

  return (
    <header className="topbar" ref={bar}>
      <button
        className="secondary icon menu-btn"
        aria-label={open === 'nav' ? 'Close menu' : 'Open menu'}
        aria-expanded={open === 'nav'}
        aria-controls="main-nav"
        onClick={() => toggle('nav')}
      >
        {open === 'nav' ? <X {...ICON} /> : <Menu {...ICON} />}
      </button>

      <NavMenus user={user} />
      <ModuleSearch user={user} />
      {open === 'nav' && (
        <div id="main-nav" className="nav-drawer">
          <NavPanel user={user} mode="drawer" onNavigate={() => setMenu(null)} />
        </div>
      )}

      <BrandLink />

      <div className="topbar-end">
        {user.roles.includes('admin') && <CurrentConfigSet />}
        <GlobalSearch />
        {isStaff(user) && <AgentPanelToggle />}
        <AccountMenu
          user={user}
          open={open === 'account'}
          onToggle={() => toggle('account')}
          theme={theme}
          onSwitchTheme={switchTheme}
          onSignOut={signOut}
          onChanged={onChanged}
        />
      </div>
    </header>
  )
}

export function AccountMenu({
  user,
  open,
  onToggle,
  theme,
  onSwitchTheme,
  onSignOut,
  onChanged,
}: {
  user: User
  open: boolean
  onToggle: () => void
  theme: Theme
  onSwitchTheme: () => void
  onSignOut: () => void
  onChanged: (user: User) => void
}) {
  const { pathname, search } = useLocation()
  const availability = user.availability ?? 'available'
  const [error, setError] = useState('')
  // Whether someone is free to take work, and AI assistants, are for people here.
  const outside = isCustomer(user)
  // The page they start on, known once their settings are loaded.
  const [home, setHome] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    if (!open || outside) return
    let current = true
    loadUserSettings(user.id)
      .then(() => current && setHome(getHomepage()))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [open, outside, user.id])
  const here = pathname + search

  async function setAvailability(next: Availability) {
    setError('')
    try {
      onChanged(await api<User>('/me', { method: 'PATCH', body: { availability: next } }))
    } catch {
      setError('Could not change your status. Try again.')
    }
  }

  return (
    <div className="account">
      <button
        className="account-btn"
        aria-label={outside ? `Account menu for ${user.name}` : `Account menu for ${user.name}, ${AVAILABILITY_LABEL[availability]}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggle}
      >
        <Avatar name={user.name} availability={outside ? undefined : availability} />
        <span className="account-name">{user.name}</span>
        <ChevronDown size={14} strokeWidth={1.5} />
      </button>
      {open && (
        <div className="account-menu" role="menu">
          <div className="account-id">
            <strong>{user.name}</strong>
            <span>{user.email}</span>
          </div>
          {!outside && <div className="availability" role="group" aria-label="Your status">
            <span className="menu-label">Status</span>
            {AVAILABILITIES.map((a) => (
              <button
                key={a}
                role="menuitemradio"
                aria-checked={a === availability}
                className={`menu-item avail-option${a === availability ? ' current' : ''}`}
                onClick={() => a !== availability && setAvailability(a)}
              >
                <span className={`avail-dot ${a}`} aria-hidden="true" />
                <span className="avail-text">
                  {AVAILABILITY_LABEL[a]}
                  <span>{AVAILABILITY_NOTE[a]}</span>
                </span>
                {a === availability && <Check {...ICON} className="avail-check" />}
              </button>
            ))}
            {error && (
              <p role="alert" className="error small">
                {error}
              </p>
            )}
          </div>}
          {!outside && <div className="menu-sep" />}
          <button role="menuitem" className="menu-item" onClick={onSwitchTheme}>
            {theme === 'dark' ? <Sun {...ICON} /> : <Moon {...ICON} />}
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
          {user.hrEnabled && (
            <Link role="menuitem" className="menu-item" to={pathname.startsWith('/hr') ? '/hr/me' : '/account/details'}>
              <IdCard {...ICON} />
              My details
            </Link>
          )}
          {!outside && (
            <>
              <Link role="menuitem" className="menu-item" to="/dashboards">
                <LayoutDashboard {...ICON} />
                My dashboards
              </Link>
              <Link role="menuitem" className="menu-item" to="/account/homepage">
                <House {...ICON} />
                Set homepage
              </Link>
              {home !== undefined && !pathname.startsWith('/account/') && (
                <button
                  role="menuitem"
                  className="menu-item"
                  disabled={home === here}
                  onClick={() => {
                    setHomepage(here)
                    setHome(here)
                  }}
                >
                  <Check {...ICON} style={home === here ? undefined : { visibility: 'hidden' }} />
                  {home === here ? 'This page is your homepage' : 'Use this page as homepage'}
                </button>
              )}
              <div className="menu-sep" />
            </>
          )}
          <Link role="menuitem" className="menu-item" to="/account/password">
            <KeyRound {...ICON} />
            Change password
          </Link>
          {!outside && (
            <Link role="menuitem" className="menu-item" to="/account/tokens">
              <Plug {...ICON} />
              Connect an AI assistant
            </Link>
          )}
          <button role="menuitem" className="menu-item" onClick={onSignOut}>
            <LogOut {...ICON} />
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}

const AVAILABILITIES: Availability[] = ['available', 'busy', 'away', 'offline']

export function Avatar({ name, availability }: { name: string; availability?: Availability }) {
  const parts = name.trim().split(/\s+/)
  const letters = ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
  return (
    <span className="avatar" aria-hidden="true">
      {letters}
      {availability && <span className={`avail-dot ${availability}`} />}
    </span>
  )
}

function BrandLink() {
  const { org } = useBrand()
  return (
    <Link to="/" className="brand" aria-label={`${brandLabel(org)} home`}>
      <HeaderBrand />
    </Link>
  )
}
