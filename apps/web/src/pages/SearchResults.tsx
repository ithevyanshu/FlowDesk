import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Link } from '../nav/Link'
import { useHere } from '../nav/addresses'
import { api } from '../api'
import { RecordHeader } from '../Record'
import type { SearchHit, SearchResults as Found } from '../search'
import { searchTarget } from '../search'
import { ErrorLine } from '../RecordParts'

/** The full results of a global search, grouped by type, as far as the person may see. */
export default function SearchResults() {
  const [params] = useSearchParams()
  const q = params.get('q') ?? ''
  // A new search starts the page afresh: its box shows the words searched.
  return <Results key={q} q={q} />
}

function Results({ q }: { q: string }) {
  const navigate = useNavigate()
  const here = useHere()
  const [draft, setDraft] = useState(q)
  const [results, setResults] = useState<Found | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!q.trim()) return
    let current = true
    api<Found>(`/search?q=${encodeURIComponent(q.trim())}&limit=25`)
      .then((r) => current && setResults(r))
      .catch(() => current && setError('Could not search. Try again.'))
    return () => {
      current = false
    }
  }, [q])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (draft.trim()) navigate(here(await searchTarget(draft)))
  }

  const count = results ? results.groups.reduce((n, g) => n + (g.total ?? g.items.length), 0) + (results.exact && !results.groups.length ? 1 : 0) : 0
  const hit = (h: SearchHit) => (
    <li key={`${h.table}-${h.id}`}>
      <Link to={h.url}>
        {h.number && <span className="search-hit-num">{h.number}</span>}
        <span className="search-hit-title">{h.title}</span>
      </Link>
      {h.detail && <span className="search-hit-detail">{h.detail}</span>}
    </li>
  )

  return (
    <section className="search-page">
      <RecordHeader title="Search" meta={results ? `${count} ${count === 1 ? 'result' : 'results'} for “${results.query}”` : undefined} />
      <form className="filters" role="search" onSubmit={(e) => void submit(e)}>
        <input type="search" aria-label="Search tickets, subtasks, problems, changes, assets, customers, articles and people" placeholder="Number, Sys ID, title or name" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
        <button type="submit">Search</button>
      </form>
      <ErrorLine>{error}</ErrorLine>
      {!q.trim() && <p className="muted">Search tickets, subtasks, problems, changes, assets, customers, articles and people by number, Sys ID, title or name.</p>}
      {q.trim() && !results && !error && <p className="muted">Searching…</p>}
      {results && !results.exact && results.groups.length === 0 && <p className="empty">Nothing you can see matches “{results.query}”.</p>}
      {results?.exact && (
        <section className="search-group" aria-labelledby="search-exact">
          <h2 id="search-exact">Exact match</h2>
          <ul className="search-list">{hit(results.exact)}</ul>
        </section>
      )}
      {results?.groups.map((g) => (
        <section key={g.type} className="search-group" aria-labelledby={`search-${g.type}`}>
          <div className="related-list-head">
            <h2 id={`search-${g.type}`}>
              {g.label} <span className="muted">{g.total ?? g.items.length}</span>
            </h2>
            {g.more && <Link to={g.more}>Show in the list</Link>}
          </div>
          <ul className="search-list">{g.items.map(hit)}</ul>
          {g.total !== undefined && g.total > g.items.length && (
            <p className="muted small">
              Showing the first {g.items.length}. {g.more && <Link to={g.more}>See all {g.total}</Link>}
            </p>
          )}
        </section>
      ))}
    </section>
  )
}
