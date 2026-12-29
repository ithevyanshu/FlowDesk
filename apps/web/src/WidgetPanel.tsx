import type { ReactNode } from 'react'
import { Link } from './nav/Link'
import { ErrorLine } from './RecordParts'

interface Loaded<T> {
  data: T | null
  failed: boolean
}

/** A widget with a heading, a link to all of it, and what it loaded. */
export function WidgetPanel<T>({ title, more, load, children }: { title: string; more?: { to: string; label?: string }; load: Loaded<T>; children: (data: T) => ReactNode }) {
  return (
    <article className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
        {more && <Link to={more.to}>{more.label ?? 'See all'}</Link>}
      </div>
      {load.failed ? <ErrorLine>Could not load this. Reload the page to try again.</ErrorLine> : load.data === null ? <p className="muted">Loading…</p> : children(load.data)}
    </article>
  )
}

/** One figure, linked to what it counts. A figure that couldn't be loaded shows no number. */
export function StatTile({ title, value, to, note }: { title: string; value: ReactNode; to: string; note?: string }) {
  return (
    <Link to={to} className="stat">
      <span className="stat-label">{title}</span>
      <span className="stat-value">{value}</span>
      {note && <span className="stat-note">{note}</span>}
    </Link>
  )
}

/** A figure worked out from one request. */
export function LoadedStat<T>({ title, to, note, load, value }: { title: string; to: string; note?: string; load: Loaded<T>; value: (data: T) => ReactNode }) {
  return <StatTile title={title} to={to} note={load.failed ? 'Could not load this' : note} value={load.data === null ? '–' : value(load.data)} />
}

export interface Row {
  key: string
  to: string
  number?: string
  title: ReactNode
  /** A state chip, or a word at the end of the row. */
  end?: ReactNode
  when?: ReactNode
}
/** Records, one a line, each linked to its page. */
export function RowList({ rows, empty }: { rows: Row[]; empty: string }) {
  if (!rows.length) return <p className="muted">{empty}</p>
  return (
    <ul className="recent">
      {rows.map((r) => (
        <li key={r.key}>
          <Link to={r.to} className={r.number ? 'recent-row' : 'recent-row follow-up-row'}>
            {r.number && <span className="num">{r.number}</span>}
            <span className="recent-title">{r.title}</span>
            {(r.number || r.end) && <span className={typeof r.end === 'string' ? 'muted' : undefined}>{r.end}</span>}
            {r.when && <span className="when">{r.when}</span>}
          </Link>
        </li>
      ))}
    </ul>
  )
}
