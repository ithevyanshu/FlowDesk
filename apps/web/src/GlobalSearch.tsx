import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Search } from 'lucide-react'
import { api } from './api'
import { useHere } from './nav/addresses'
import { searchTarget, type SearchHit, type SearchResults } from './search'

/**
 * The top bar's search: tickets, subtasks, problems, changes, assets, customers, deals, articles and people by number, Sys ID, title or name,
 * grouped by type and limited to what the person may see. Ctrl+K (⌘K) jumps here; Enter opens
 * the full results page, or the record itself for a number or Sys ID.
 */
export function GlobalSearch() {
  const navigate = useNavigate()
  const here = useHere()
  const location = useLocation()
  const input = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const list = useId()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<SearchResults | null>(null)
  // Remember the page the dropdown opened on, so it reads as closed after navigating.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const page = location.pathname + location.search
  const open = openOn === page
  const setOpen = (on: boolean) => setOpenOn(on ? page : null)
  const [active, setActive] = useState(-1)

  // Ctrl+K or ⌘K, anywhere: jump to the search box.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpenOn(null)
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // Search as they type, a moment after they stop.
  useEffect(() => {
    const text = q.trim()
    if (text.length < 2) return
    let current = true
    const timer = setTimeout(() => {
      api<SearchResults>(`/search?q=${encodeURIComponent(text)}&limit=5`)
        .then((r) => {
          if (!current) return
          setResults(r)
          setActive(-1)
        })
        .catch(() => current && setResults(null))
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [q])

  // Results for text since shortened don't show.
  const long = q.trim().length >= 2
  const hits: SearchHit[] = results && long ? [...(results.exact ? [results.exact] : []), ...results.groups.flatMap((g) => g.items.filter((i) => i.id !== results.exact?.id))] : []

  const go = (url: string) => {
    setOpen(false)
    input.current?.blur()
    navigate(here(url))
  }

  async function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      if (open) setOpen(false)
      else input.current?.blur()
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hits.length) return
      e.preventDefault()
      setOpen(true)
      setActive((i) => (e.key === 'ArrowDown' ? (i + 1) % hits.length : i <= 0 ? hits.length - 1 : i - 1))
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (open && active >= 0 && hits[active]) return go(hits[active].url)
      if (!q.trim()) return
      go(await searchTarget(q))
    }
  }

  const option = (hit: SearchHit) => {
    const i = hits.indexOf(hit)
    return (
      <li
        key={`${hit.table}-${hit.id}`}
        id={`${list}-${i}`}
        role="option"
        aria-selected={i === active}
        className={`search-hit${i === active ? ' active' : ''}`}
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={() => setActive(i)}
        onClick={() => go(hit.url)}
      >
        {hit.number && <span className="search-hit-num">{hit.number}</span>}
        <span className="search-hit-title">{hit.title}</span>
        {hit.detail && <span className="search-hit-detail">{hit.detail}</span>}
      </li>
    )
  }

  const showing = open && long && results !== null
  return (
    <div className="global-search" ref={box}>
      <Search size={16} strokeWidth={1.5} aria-hidden="true" className="global-search-icon" />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label="Search tickets, subtasks, problems, changes, assets, customers, deals, articles and people"
        aria-expanded={showing}
        aria-controls={list}
        aria-autocomplete="list"
        aria-activedescendant={showing && active >= 0 ? `${list}-${active}` : undefined}
        placeholder="Search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => void onKeyDown(e)}
      />
      <kbd className="global-search-key" aria-hidden="true">
        Ctrl K
      </kbd>
      {showing && (
        <div className="global-search-results">
          <ul id={list} role="listbox" aria-label="Search results">
            {results.exact && (
              <li role="presentation">
                <span className="search-group-label">Exact match</span>
                <ul role="group">{option(results.exact)}</ul>
              </li>
            )}
            {results.groups.map((g) => {
              const items = g.items.filter((i) => i.id !== results.exact?.id)
              if (!items.length) return null
              return (
                <li key={g.type} role="presentation">
                  <span className="search-group-label">{g.label}</span>
                  <ul role="group" aria-label={g.label}>
                    {items.map(option)}
                  </ul>
                </li>
              )
            })}
          </ul>
          {!hits.length && <p className="search-none">Nothing you can see matches “{q.trim()}”.</p>}
          <button type="button" className="link search-all" onMouseDown={(e) => e.preventDefault()} onClick={() => go(`/search?q=${encodeURIComponent(q.trim())}`)}>
            See all results <span className="muted">Enter</span>
          </button>
        </div>
      )}
    </div>
  )
}
