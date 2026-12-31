import type { ReactNode } from 'react'
import { Link } from './nav/Link'
import { ChevronLeft } from 'lucide-react'

export interface RelatedLink {
  to: string
  label: string
}

/**
 * The top of every record page and list: where it sits (back to its list), its title,
 * its actions, and links to the records it relates to, so lists and forms lead to each other.
 */
export function RecordHeader({
  back,
  number,
  title,
  badges,
  meta,
  actions,
  related,
}: {
  back?: RelatedLink
  /** A record's number, over its title. */
  number?: string
  title: ReactNode
  /** A record's state and what kind it is, under its title. */
  badges?: ReactNode
  meta?: ReactNode
  actions?: ReactNode
  related?: RelatedLink[]
}) {
  return (
    <header className="record-head">
      {back && (
        <Link to={back.to} className="record-back">
          <ChevronLeft size={16} strokeWidth={1.5} aria-hidden="true" />
          {back.label}
        </Link>
      )}
      <div className="record-title">
        <div>
          {number && <span className="record-number">{number}</span>}
          <h1>{title}</h1>
          {badges && <div className="badges">{badges}</div>}
          {meta && <p className="muted record-meta">{meta}</p>}
        </div>
        {actions && <div className="record-actions">{actions}</div>}
      </div>
      {related && related.length > 0 && (
        <nav className="related" aria-label="Related">
          <span className="related-label">Related</span>
          {related.map((r) => (
            <Link key={r.to} to={r.to}>
              {r.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  )
}

/** A short status line under a form: what just happened, or what went wrong. */
/** Runs once as the message appears: on a long page the button that led to it can be far away. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' })

export function Notice({ error, notice }: { error?: string; notice?: string }) {
  return (
    <>
      {error && (
        <p key={`error:${error}`} ref={intoView} role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p key={`notice:${notice}`} ref={intoView} role="status" className="notice">
          {notice}
        </p>
      )}
    </>
  )
}
