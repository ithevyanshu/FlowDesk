import { useEffect, useRef, useState, type ComponentType } from 'react'
import { Link, useLocation } from 'react-router'
import { ChevronDown, Clock, ExternalLink, LayoutGrid, Link2, Pin, PinOff, Star, type LucideProps } from 'lucide-react'
import { type User } from '../api'
import { useMenuSections } from './menuSections'
import { modulesFor } from './modules'
import { ResizeHandle } from '../ResizeHandle'
import { clearHistory, isFavorite, setPinned, setTab, toggleFavorite, useNav, type Entry, type NavTab } from './navStore'

const ICON = { size: 16, strokeWidth: 1.5 } as const

const TABS: { tab: NavTab; label: string; icon: ComponentType<LucideProps> }[] = [
  { tab: 'modules', label: 'Modules', icon: LayoutGrid },
  { tab: 'favorites', label: 'Favorites', icon: Star },
  { tab: 'history', label: 'History', icon: Clock },
]

/** Top-bar buttons that open each list as a drop-down, or switch the pinned panel's list. */
export function NavMenus({ user }: { user: User }) {
  const nav = useNav()
  const location = useLocation()
  const [open, setOpen] = useState<{ tab: NavTab; path: string } | null>(null)
  const isOpen = open !== null && open.path === location.pathname + location.search
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isOpen) return
    const onClick = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null)
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [isOpen])

  const choose = (tab: NavTab) => {
    setTab(tab)
    if (nav.pinned) return // the pinned panel shows it
    setOpen(isOpen && nav.tab === tab ? null : { tab, path: location.pathname + location.search })
  }

  return (
    <div className="nav-menus" ref={box}>
      {TABS.map(({ tab, label, icon: Icon }) => {
        const current = nav.tab === tab && (nav.pinned || isOpen)
        return (
          <button
            key={tab}
            className={`nav-menu-btn${current ? ' active' : ''}`}
            aria-expanded={nav.pinned ? undefined : isOpen && nav.tab === tab}
            aria-pressed={nav.pinned ? nav.tab === tab : undefined}
            aria-haspopup={nav.pinned ? undefined : 'dialog'}
            onClick={() => choose(tab)}
          >
            <Icon {...ICON} />
            {label}
            {!nav.pinned && <ChevronDown size={14} strokeWidth={1.5} className="chev" />}
          </button>
        )
      })}
      {isOpen && !nav.pinned && (
        <div className="nav-pop" role="dialog" aria-label={TABS.find((t) => t.tab === nav.tab)!.label}>
          <NavPanel user={user} mode="dropdown" onNavigate={() => setOpen(null)} />
        </div>
      )}
    </div>
  )
}

/** The pinned panel: a fixed column on the left of the page. */
export function PinnedNav({ user }: { user: User }) {
  const nav = useNav()
  if (!nav.pinned) return null
  return (
    <aside className="side-nav" aria-label="Navigation">
      <NavPanel user={user} mode="pinned" />
      <ResizeHandle side="nav" label="Resize the navigation panel" />
    </aside>
  )
}

/**
 * The lists themselves: Modules, Favorites and History, with a filter, stars, and the pin.
 * `drawer` is the narrow-screen menu, which cannot be pinned.
 */
export function NavPanel({ user, mode, onNavigate }: { user: User; mode: 'dropdown' | 'pinned' | 'drawer'; onNavigate?: () => void }) {
  const nav = useNav()
  const custom = useMenuSections(user.id)
  const location = useLocation()
  const [filter, setFilter] = useState('')
  // Which menu groups are folded away, remembered on this browser.
  const [closed, setClosed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('flowdesk.nav.closed') ?? '[]') as string[]
    } catch {
      return []
    }
  })
  const toggleGroup = (name: string) =>
    setClosed((c) => {
      const next = c.includes(name) ? c.filter((n) => n !== name) : [...c, name]
      localStorage.setItem('flowdesk.nav.closed', JSON.stringify(next))
      return next
    })
  const here = location.pathname + location.search
  const q = filter.trim().toLowerCase()
  const match = (e: Entry) => !q || e.label.toLowerCase().includes(q) || (e.meta ?? '').toLowerCase().includes(q)

  const row = (e: Entry, Icon?: ComponentType<LucideProps>, extra?: string) => {
    // A topic an admin added can be a website, which opens beside FlowDesk.
    const site = !e.path.startsWith('/')
    const inside = (
      <>
        {Icon ? <Icon {...ICON} /> : site ? <ExternalLink {...ICON} /> : <span className="nav-dot" aria-hidden="true" />}
        <span className="nav-label">{e.label}</span>
        {(extra ?? e.meta) && <span className="nav-meta">{extra ?? e.meta}</span>}
      </>
    )
    return (
    <li key={e.path}>
      {site ? (
        <a href={e.path} target="_blank" rel="noopener noreferrer" className="nav-item" title="Opens in a new tab" onClick={onNavigate}>
          {inside}
        </a>
      ) : (
        <Link to={e.path} className={`nav-item${e.path === here ? ' current' : ''}`} aria-current={e.path === here ? 'page' : undefined} onClick={onNavigate}>
          {inside}
        </Link>
      )}
      <button
        className={`nav-star${isFavorite(e.path) ? ' on' : ''}`}
        aria-label={isFavorite(e.path) ? `Remove ${e.label} from favorites` : `Add ${e.label} to favorites`}
        aria-pressed={isFavorite(e.path)}
        onClick={() => toggleFavorite({ path: e.path, label: e.label, meta: e.meta })}
      >
        <Star size={14} strokeWidth={1.5} />
      </button>
    </li>
    )
  }

  const builtIn = modulesFor(user)
  const icons = new Map(builtIn.flatMap((g) => g.items.map((m) => [m.path, m.icon] as const)))
  const modules = [
    ...builtIn.map((g) => ({ ...g, id: g.name })),
    // The workspace's own, after FlowDesk's. Known by id: one can have the name of a built-in section.
    ...custom.map((s) => ({ id: s.id, name: s.name, items: s.topics.map((t) => ({ path: t.address, label: t.label, icon: icons.get(t.address) ?? (t.address.startsWith('/') ? Link2 : ExternalLink) })) })),
  ]
    .map((g) => ({ ...g, items: g.items.filter(match) }))
    .filter((g) => g.items.length)

  return (
    <div className={`nav-panel ${mode}`}>
      {mode === 'drawer' && (
        <div className="tabs nav-tabs" role="tablist" aria-label="Navigation lists">
          {TABS.map((t) => (
            <button key={t.tab} role="tab" aria-selected={nav.tab === t.tab} className={nav.tab === t.tab ? 'tab active' : 'tab'} onClick={() => setTab(t.tab)}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      <div className="nav-head">
        <input
          type="search"
          className="nav-filter"
          placeholder={`Filter ${nav.tab}`}
          aria-label={`Filter ${nav.tab}`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          autoFocus={mode === 'dropdown'}
        />
        {mode !== 'drawer' && (
          <button
            className="secondary icon nav-pin"
            aria-label={nav.pinned ? 'Unpin the navigation panel' : 'Pin as a side panel'}
            title={nav.pinned ? 'Unpin' : 'Pin as a side panel'}
            onClick={() => {
              setPinned(!nav.pinned)
              onNavigate?.()
            }}
          >
            {nav.pinned ? <PinOff {...ICON} /> : <Pin {...ICON} />}
          </button>
        )}
      </div>

      <div className="nav-lists">
        {nav.tab === 'modules' &&
          (modules.length ? (
            modules.map((g) => (
              <section key={g.id} className="nav-group">
                <h3>
                  <button
                    type="button"
                    className="nav-group-toggle"
                    aria-expanded={!!q || !closed.includes(g.id)}
                    onClick={() => toggleGroup(g.id)}
                  >
                    <ChevronDown {...ICON} className="nav-chevron" aria-hidden="true" />
                    {g.name}
                  </button>
                </h3>
                {(q || !closed.includes(g.id)) && <ul>{g.items.map((m) => row(m, m.icon))}</ul>}
              </section>
            ))
          ) : (
            <p className="nav-empty">No module matches</p>
          ))}

        {nav.tab === 'favorites' &&
          (nav.favorites.length ? (
            <ul>{nav.favorites.filter(match).map((f) => row(f, icons.get(f.path)))}</ul>
          ) : (
            <p className="nav-empty">Star a module, ticket or article to keep it here</p>
          ))}

        {nav.tab === 'history' &&
          (nav.history.length ? (
            <>
              <ul>
                {nav.history.filter(match).map((h, i, list) => {
                  // Show the time only where it changes from the row above, so a run of "just now" reads once.
                  const when = ago(h.at)
                  return row(h, icons.get(h.path), i > 0 && ago(list[i - 1].at) === when ? '' : when)
                })}
              </ul>
              <button className="link nav-clear" onClick={clearHistory}>
                Clear history
              </button>
            </>
          ) : (
            <p className="nav-empty">Pages and tickets you open show up here</p>
          ))}
      </div>
    </div>
  )
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' })
function ago(at: number) {
  const s = Math.round((at - Date.now()) / 1000)
  if (s > -60) return 'just now'
  if (s > -3600) return rtf.format(Math.round(s / 60), 'minute')
  if (s > -86400) return rtf.format(Math.round(s / 3600), 'hour')
  return rtf.format(Math.round(s / 86400), 'day')
}
