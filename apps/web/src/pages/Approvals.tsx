import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, formatDate, type ApprovalInboxItem } from '../api'

/** Requests waiting for the signed-in approver's decision. */
export default function Approvals() {
  const [items, setItems] = useState<ApprovalInboxItem[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<ApprovalInboxItem[]>('/approvals')
      .then(setItems)
      .catch(() => setError('Could not load your approvals'))
  }, [])

  return (
    <section>
      <div className="toolbar">
        <h1>Approvals</h1>
      </div>
      {error && <p className="error">{error}</p>}
      {items && items.length === 0 && <p className="empty">Nothing is waiting for you</p>}
      {items && items.length > 0 && (
        <table className="tickets">
          <thead>
            <tr>
              <th>Request</th>
              <th>Requested by</th>
              <th>Your step</th>
              <th>Waiting since</th>
            </tr>
          </thead>
          <tbody>
            {items.map((a) => (
              <tr key={a.id}>
                <td>
                  <Link to={`/tickets/${a.ticket.number}`}>{a.ticket.title}</Link>
                  <span className="meta">
                    <span>{a.ticket.number}</span>
                    {a.catalogItem && <span>{a.catalogItem.name}</span>}
                  </span>
                </td>
                <td>{a.requester.name}</td>
                <td className="when">
                  {a.step} of {a.steps}
                </td>
                <td className="when">{formatDate(a.waitingSince)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
