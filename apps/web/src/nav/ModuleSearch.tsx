import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useNavigate } from 'react-router'
import { ExternalLink, Search } from 'lucide-react'
import { type User } from '../api'
import { useTab } from './addresses'
import { useModuleGroups, type ModuleTopic } from './moduleGroups'

/** Ctrl+/ (⌘/ on a Mac), anywhere at the desk: a popup that finds a topic of the Modules menu and opens it. */
export function ModuleSearch({ user }: { user: User }) {
  const dialog = useRef<HTMLDialogElement>(null)
  // Mounted only while it's open, so each time starts from an empty search.
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key !== '/') return
      e.preventDefault()
      const box = dialog.current
      if (!box) return
      if (box.open) return box.close()
      // Another dialog may hold unsaved changes: don't cover it.
      if (document.querySelector('dialog[open]')) return
      setOpen(true)
      box.showModal()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return (
    <dialog
      ref={dialog}
      className="module-search"
      aria-label="Search modules"
      onClose={() => setOpen(false)}
      // Its content fills it, so a press on the dialog itself is one outside the popup.
      onMouseDown={(e) => e.target === e.currentTarget && dialog.current?.close()}
    >
      {open && <Finder user={user} onDone={() => dialog.current?.close()} />}
    </dialog>
  )
}

function Finder({ user, onDone }: { user: User; onDone: () => void }) {
  const groups = useModuleGroups(user)
  const navigate = useNavigate()
  const newTab = useTab()
  const list = useId()
  const input = useRef<HTMLInputElement>(null)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)

  useEffect(() => {
    input.current?.focus()
  }, [])
  useEffect(() => {
    // Returning nothing matters: newer browsers' scrollIntoView gives a promise, which React would call as a cleanup.
    document.getElementById(`${list}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [list, active])

  // Every word, in any order, in the topic's name or its section's: "cal change", "platform".
  const words = q.trim().toLowerCase().split(/\s+/)
  const found = groups
    .map((g) => ({ ...g, items: g.items.filter((m) => words.every((w) => `${m.label} ${g.name}`.toLowerCase().includes(w))) }))
    .filter((g) => g.items.length)
  const topics = found.flatMap((g) => g.items)

  const outside = (t: ModuleTopic) => !t.path.startsWith('/') || !!newTab(t.path).target
  const go = (t: ModuleTopic) => {
    onDone()
    if (outside(t)) window.open(t.path, '_blank', 'noopener,noreferrer')
    else void navigate(t.path)
  }
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (topics[active]) go(topics[active])
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && topics.length) {
      e.preventDefault()
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : topics.length - 1)) % topics.length)
    }
  }

  return (
    <div className="module-search-box">
      <div className="module-search-field">
        <Search size={18} strokeWidth={1.5} aria-hidden="true" />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Search modules"
          aria-expanded={topics.length > 0}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={topics.length ? `${list}-${active}` : undefined}
          placeholder="Search modules"
          autoComplete="off"
          spellCheck={false}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
        />
        <kbd aria-hidden="true">Esc</kbd>
      </div>
      <ul id={list} role="listbox" aria-label="Modules" className="module-search-list">
        {found.map((g) => (
          <li key={g.id} role="presentation">
            <span className="search-group-label">{g.name}</span>
            <ul role="group" aria-label={g.name}>
              {g.items.map((t) => {
                const i = topics.indexOf(t)
                return (
                  <li
                    key={t.path}
                    id={`${list}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className={`search-hit${i === active ? ' active' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseMove={() => i !== active && setActive(i)}
                    onClick={() => go(t)}
                  >
                    <t.icon size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span className="search-hit-title">{t.label}</span>
                    {outside(t) && <ExternalLink size={14} strokeWidth={1.5} role="img" aria-label="opens in a new tab" className="new-tab" />}
                  </li>
                )
              })}
            </ul>
          </li>
        ))}
      </ul>
      {!topics.length && (
        <p className="search-none" role="status">
          No module matches “{q.trim()}”.
        </p>
      )}
    </div>
  )
}
