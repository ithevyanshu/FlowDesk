import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { ChevronDown, KeyRound, LogOut, Menu, Moon, Sun, X } from 'lucide-react'
import { api, type User } from './api'
import { Logo } from './Logo'
import { NavMenus, NavPanel } from './nav/Navigator'
import { useRecordVisits } from './nav/modules'
import { initNav } from './nav/navStore'
import { applyTheme, currentTheme, watchSystemTheme, type Theme } from './theme'

const ICON = { size: 16, strokeWidth: 1.5 } as const

/**
 * Wide screens: links left, logo centre, account right.
 * Narrow screens: a hamburger on the left opens the links, and the avatar on the right opens an account menu.
 */
export function TopBar({ user, onSignedOut }: { user: User; onSignedOut: () => void }) {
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
      {open === 'nav' && (
        <div id="main-nav" className="nav-drawer">
          <NavPanel user={user} mode="drawer" onNavigate={() => setMenu(null)} />
        </div>
      )}

      <Link to="/" className="brand" aria-label="FlowDesk home">
        <Logo />
      </Link>

      <div className="account">
        {/* wide screens */}
        <span className="who" title={user.email}>
          <Avatar name={user.name} />
          <span>{user.name}</span>
        </span>
        <button className="secondary icon wide-only" aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`} onClick={switchTheme}>
          {theme === 'dark' ? <Sun {...ICON} /> : <Moon {...ICON} />}
        </button>
        <Link to="/account/password" className="button secondary icon wide-only" aria-label="Change password" title="Change password">
          <KeyRound {...ICON} />
        </Link>
        <button className="secondary icon wide-only" aria-label="Sign out" title="Sign out" onClick={signOut}>
          <LogOut {...ICON} />
        </button>

        {/* narrow screens */}
        <button
          className="account-btn"
          aria-label="Account menu"
          aria-haspopup="menu"
          aria-expanded={open === 'account'}
          onClick={() => toggle('account')}
        >
          <Avatar name={user.name} />
          <ChevronDown size={14} strokeWidth={1.5} />
        </button>
        {open === 'account' && (
          <div className="account-menu" role="menu">
            <div className="account-id">
              <strong>{user.name}</strong>
              <span>{user.email}</span>
            </div>
            <button role="menuitem" className="menu-item" onClick={switchTheme}>
              {theme === 'dark' ? <Sun {...ICON} /> : <Moon {...ICON} />}
              {theme === 'dark' ? 'Light mode' : 'Dark mode'}
            </button>
            <Link role="menuitem" className="menu-item" to="/account/password">
              <KeyRound {...ICON} />
              Change password
            </Link>
            <button role="menuitem" className="menu-item" onClick={signOut}>
              <LogOut {...ICON} />
              Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  )
}

function Avatar({ name }: { name: string }) {
  const parts = name.trim().split(/\s+/)
  const letters = ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
  return (
    <span className="avatar" aria-hidden="true">
      {letters}
    </span>
  )
}
