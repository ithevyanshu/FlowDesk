import type { ReactNode } from 'react'
import { Link } from 'react-router'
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
  title,
  meta,
  actions,
  related,
}: {
  back?: RelatedLink
  title: ReactNode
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
          <h1>{title}</h1>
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
export function Notice({ error, notice }: { error?: string; notice?: string }) {
  return (
    <>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
    </>
  )
}
