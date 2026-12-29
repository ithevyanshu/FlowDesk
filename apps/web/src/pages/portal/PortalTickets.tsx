import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, formatDate, STATUS_LABEL, TYPE_LABEL, type Page, type TicketListItem, type TicketStatus, type User } from '../../api'
import { ErrorLine, Loading } from '../../RecordParts'
import { RecordHeader } from '../../Record'

const SHOW: Record<string, { label: string; statuses?: TicketStatus[] }> = {
  open: { label: 'Open', statuses: ['pending_approval', 'new', 'assigned', 'in_progress', 'on_hold'] },
  resolved: { label: 'Waiting for you', statuses: ['resolved'] },
  closed: { label: 'Closed', statuses: ['closed', 'rejected'] },
  all: { label: 'All' },
}

/** The tickets this person raised or that affect them, in the portal: no desk columns, no queues. */
export default function PortalTickets({ user }: { user: User }) {
  const [params, setParams] = useSearchParams()
  const show = SHOW[params.get('show') ?? ''] ? params.get('show')! : 'open'
  // A customer who sees their company's tickets starts with all of them.
  const company = !!user.companyTickets && params.get('whose') !== 'mine'
  const list = `${show}:${company}`
  const [page, setPage] = useState<{ show: string; items: TicketListItem[]; total: number } | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    const query = new URLSearchParams({ ...(!company && { requester: 'involved' }), pageSize: '50' })
    for (const s of SHOW[show].statuses ?? []) query.append('status', s)
    api<Page<TicketListItem>>(`/tickets?${query}`)
      .then((p) => current && setPage({ show: list, items: p.items, total: p.total }))
      .catch(() => current && setError('Could not load your tickets'))
    return () => {
      current = false
    }
  }, [show, company, list])

  const items = page?.show === list ? page.items : null
  return (
    <section className="portal-page">
      <RecordHeader
        title={user.companyTickets ? 'Tickets' : 'My tickets'}
        actions={
          <>
            <Link to="/portal/report" className="button secondary">
              Report an incident
            </Link>
            <Link to="/portal/request" className="button">
              Request something
            </Link>
          </>
        }
      />
      <nav className="tabs" aria-label="Which tickets">
        {Object.entries(SHOW).map(([key, s]) => (
          <button key={key} type="button" className={key === show ? 'tab active' : 'tab'} aria-pressed={key === show} onClick={() => setParams({ ...(key !== 'open' && { show: key }), ...(params.has('whose') && { whose: 'mine' }) })}>
            {s.label}
          </button>
        ))}
      </nav>
      {user.companyTickets && (
        <label className="check portal-whose">
          <input type="checkbox" checked={!company} onChange={(e) => setParams({ ...(show !== 'open' && { show }), ...(e.target.checked && { whose: 'mine' }) })} /> Only the ones I raised or that affect me
        </label>
      )}
      <ErrorLine>{error}</ErrorLine>
      {!items && !error && <Loading />}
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
                  <span className="muted small">
                    {' '}
                    {TYPE_LABEL[t.type]}
                    {company && `, raised by ${t.requesterName}`}
                  </span>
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
