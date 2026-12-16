import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { api, ApiError, formatDate, STATUS_LABEL, TYPE_LABEL, type Ticket } from '../api'

export default function TicketDetail() {
  const { ref = '' } = useParams()
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api<Ticket>(`/tickets/${encodeURIComponent(ref)}`)
      .then((t) => {
        if (cancelled) return
        setError('')
        setTicket(t)
      })
      .catch((e) => !cancelled && setError(e instanceof ApiError && e.status !== 500 ? 'Ticket not found.' : 'Could not load the ticket.'))
    return () => {
      cancelled = true
    }
  }, [ref])

  if (error)
    return (
      <section>
        <p className="error">{error}</p>
        <Link to="/tickets">Back to tickets</Link>
      </section>
    )
  if (!ticket || (ref.toUpperCase() !== ticket.number && ref !== ticket.id)) return <p>Loading…</p>

  const labels = new Map(ticket.catalogItem?.formFields.map((f) => [f.key, f.label]))
  const formEntries = Object.entries(ticket.formData ?? {}).filter(([, v]) => v !== undefined && v !== '')

  return (
    <section className="detail">
      <p>
        <Link to="/tickets">← Tickets</Link>
      </p>
      <div className="detail-head">
        <span className="number">{ticket.number}</span>
        <h1>{ticket.title}</h1>
        <div className="badges">
          <span className={`status ${ticket.status}`}>{STATUS_LABEL[ticket.status]}</span>
          <span className={`pill ${ticket.priority}`}>{ticket.priority}</span>
          <span className="muted">{TYPE_LABEL[ticket.type]}</span>
        </div>
      </div>

      <div className="detail-grid">
        <article>
          <h2>Description</h2>
          {ticket.description ? <p className="prewrap">{ticket.description}</p> : <p className="muted">No description.</p>}

          {formEntries.length > 0 && (
            <>
              <h2>Request details</h2>
              <dl className="facts">
                {formEntries.map(([k, v]) => (
                  <div key={k}>
                    <dt>{labels.get(k) ?? k}</dt>
                    <dd>{typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
          <p className="muted">Comments, updates and the activity history arrive with ITSM-6 and ITSM-8.</p>
        </article>

        <aside>
          <dl className="facts">
            <Fact label="Requester" value={`${ticket.requester.name} (${ticket.requester.email})`} />
            {ticket.createdBy.id !== ticket.requester.id && <Fact label="Raised by" value={ticket.createdBy.name} />}
            <Fact label="Category" value={ticket.category?.name} />
            {ticket.catalogItem && <Fact label="Catalog item" value={ticket.catalogItem.name} />}
            <Fact label="Assignment group" value={ticket.group?.name} />
            <Fact label="Assigned to" value={ticket.assignee?.name} />
            <Fact label="Opened" value={formatDate(ticket.createdAt)} />
            <Fact label="Updated" value={formatDate(ticket.updatedAt)} />
          </dl>
        </aside>
      </div>
    </section>
  )
}

function Fact({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value ?? <span className="muted">—</span>}</dd>
    </div>
  )
}
