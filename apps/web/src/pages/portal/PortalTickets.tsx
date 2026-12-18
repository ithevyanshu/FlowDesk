import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, formatDate, STATUS_LABEL, TYPE_LABEL, type Page, type TicketListItem, type TicketStatus } from '../../api'

const SHOW: Record<string, { label: string; statuses?: TicketStatus[] }> = {
  open: { label: 'Open', statuses: ['pending_approval', 'new', 'assigned', 'in_progress', 'on_hold'] },
  resolved: { label: 'Waiting for you', statuses: ['resolved'] },
  closed: { label: 'Closed', statuses: ['closed', 'rejected'] },
  all: { label: 'All' },
}

/** The tickets this person raised or that affect them, in the portal: no desk columns, no queues. */
export default function PortalTickets() {
  const [params, setParams] = useSearchParams()
  const show = SHOW[params.get('show') ?? ''] ? params.get('show')! : 'open'
  const [page, setPage] = useState<{ show: string; items: TicketListItem[]; total: number } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    const query = new URLSearchParams({ requester: 'involved', pageSize: '50' })
    for (const s of SHOW[show].statuses ?? []) query.append('status', s)
    api<Page<TicketListItem>>(`/tickets?${query}`)
      .then((p) => current && setPage({ show, items: p.items, total: p.total }))
      .catch(() => current && setError('Could not load your tickets'))
    return () => {
      current = false
    }
  }, [show])

  const items = page?.show === show ? page.items : null
  return (
    <section className="portal-page">
      <div className="toolbar">
        <h1>My tickets</h1>
        <span className="toolbar-actions">
          <Link to="/portal/report" className="button secondary">
            Report an incident
          </Link>
          <Link to="/portal/request" className="button">
            Request something
          </Link>
        </span>
      </div>
      <nav className="tabs" aria-label="Which tickets">
        {Object.entries(SHOW).map(([key, s]) => (
          <button key={key} type="button" className={key === show ? 'tab active' : 'tab'} aria-pressed={key === show} onClick={() => setParams(key === 'open' ? {} : { show: key })}>
            {s.label}
          </button>
        ))}
      </nav>
      {error && <p className="error">{error}</p>}
      {!items && !error && <p className="muted">Loading…</p>}
      {items?.length === 0 && (
        <p className="empty">{show === 'open' ? 'Nothing open. Report a problem or ask for something when you need to.' : 'None here.'}</p>
      )}
      {items && items.length > 0 && (
        <ul className="recent">
          {items.map((t) => (
            <li key={t.id}>
              <Link to={`/portal/tickets/${t.number}`} className="recent-row">
                <span className="num">{t.number}</span>
                <span className="recent-title">
                  {t.title}
                  <span className="muted small"> {TYPE_LABEL[t.type]}</span>
                </span>
                <span className={`state ${t.status}`}>{STATUS_LABEL[t.status]}</span>
                <span className="when">{formatDate(t.updatedAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {page && page.total > (items?.length ?? 0) && <p className="muted small">Showing the latest {items?.length} of {page.total}.</p>}
    </section>
  )
}
