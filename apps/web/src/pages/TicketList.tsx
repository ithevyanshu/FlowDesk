import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, formatDate, isStaff, SLA_LABEL, STATUS_LABEL, TYPE_LABEL, type Page, type TicketListItem, type User } from '../api'

const OPEN = 'new,pending_approval,assigned,in_progress,on_hold'
/** Staff queues: which slice of the desk to look at. */
const QUEUES = [
  { label: 'All tickets', group: '', assignee: '' },
  { label: 'My groups', group: 'mine', assignee: '' },
  { label: 'My groups, unassigned', group: 'mine', assignee: 'none' },
  { label: 'Assigned to me', group: '', assignee: 'me' },
]

const VIEWS = [
  { label: 'Open', status: OPEN },
  { label: 'Resolved', status: 'resolved' },
  { label: 'Closed', status: 'closed,rejected' },
  { label: 'All', status: '' },
]

export default function TicketList({ user }: { user: User }) {
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<Page<TicketListItem> | null>(null)
  const [error, setError] = useState('')
  const status = params.get('status') ?? OPEN
  const page = Number(params.get('page') ?? 1)

  useEffect(() => {
    const query = new URLSearchParams(params)
    if (!query.has('status')) query.set('status', OPEN)
    // An empty filter means "any": leave it out rather than send an empty value.
    for (const [key, value] of [...query]) if (!value) query.delete(key)
    let cancelled = false
    api<Page<TicketListItem>>(`/tickets?${query}`)
      .then((d) => !cancelled && setData(d))
      .catch(() => !cancelled && setError('Could not load tickets.'))
    return () => {
      cancelled = true
    }
  }, [params])

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) next.set(k, v)
    if (!('page' in changes)) next.delete('page')
    setParams(next)
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <section>
      <div className="toolbar">
        <h1>{isStaff(user) ? 'Tickets' : 'My tickets'}</h1>
        <Link className="button" to="/tickets/new">
          New ticket
        </Link>
      </div>

      {(params.get('sla') === 'at_risk' || params.get('sla') === 'breached') && (
        <p className="filter-note">
          {params.get('sla') === 'at_risk' ? 'Showing open tickets close to an SLA target.' : 'Showing open tickets past an SLA target.'}{' '}
          <button type="button" className="link" onClick={() => update({ sla: '' })}>
            Show all
          </button>
        </p>
      )}
      <div className="filters">
        <div className="tabs" role="tablist">
          {VIEWS.map((v) => (
            <button
              key={v.label}
              role="tab"
              aria-selected={status === v.status}
              className={status === v.status ? 'tab active' : 'tab'}
              onClick={() => update({ status: v.status })}
            >
              {v.label}
            </button>
          ))}
        </div>
        {isStaff(user) && (
          <select
            aria-label="Queue"
            value={QUEUES.findIndex((q) => q.group === (params.get('group') ?? '') && q.assignee === (params.get('assignee') ?? ''))}
            onChange={(e) => {
              const q = QUEUES[Number(e.target.value)]
              update({ group: q.group, assignee: q.assignee })
            }}
          >
            {QUEUES.map((q, i) => (
              <option key={q.label} value={i}>
                {q.label}
              </option>
            ))}
          </select>
        )}
        <select aria-label="Type" value={params.get('type') ?? ''} onChange={(e) => update({ type: e.target.value })}>
          <option value="">All types</option>
          <option value="incident">Incidents</option>
          <option value="service_request">Service requests</option>
        </select>
        <input
          type="search"
          aria-label="Search"
          placeholder="Search number or title"
          defaultValue={params.get('q') ?? ''}
          onKeyDown={(e) => e.key === 'Enter' && update({ q: e.currentTarget.value })}
        />
      </div>

      {error && <p className="error">{error}</p>}
      {data && data.items.length === 0 && <p className="empty">No tickets in this view</p>}
      {data && data.items.length > 0 && (
        <table className="tickets">
          <thead>
            <tr>
              <th>Number</th>
              <th>Title</th>
              <th>Priority</th>
              <th>Status</th>
              {isStaff(user) && <th>Requester</th>}
              <th>Assigned to</th>
              <th>Opened</th>
              {isStaff(user) && <th>Resolve by</th>}
            </tr>
          </thead>
          <tbody>
            {data.items.map((t) => (
              <tr key={t.id}>
                <td className="num">
                  <Link to={`/tickets/${t.number}`}>{t.number}</Link>
                </td>
                <td>
                  {t.title}
                  <span className="meta">
                    <span>{TYPE_LABEL[t.type]}</span>
                    {t.categoryName && <span>{t.categoryName}</span>}
                  </span>
                </td>
                <td>
                  <span className={`prio ${t.priority}`}>{t.priority}</span>
                </td>
                <td>
                  <span className={`state ${t.status}`}>{STATUS_LABEL[t.status]}</span>
                </td>
                {isStaff(user) && <td>{t.requesterName}</td>}
                <td>{t.assigneeName ?? t.groupName ?? <span className="muted">Unassigned</span>}</td>
                <td className="when">{formatDate(t.createdAt)}</td>
                {isStaff(user) && (
                  <td className="when">
                    {t.sla ? (
                      <span className={`sla-due ${t.sla.state}`} title={SLA_LABEL[t.sla.state]}>
                        {t.sla.state === 'met' ? 'Met' : formatDate(t.sla.dueAt)}
                      </span>
                    ) : (
                      <span className="muted">None</span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {data && pages > 1 && (
        <div className="pager">
          <button className="secondary" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
            Previous
          </button>
          <span>
            Page {page} of {pages}, {data.total} tickets
          </span>
          <button className="secondary" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })}>
            Next
          </button>
        </div>
      )}
    </section>
  )
}
