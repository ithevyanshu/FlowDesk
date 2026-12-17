import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, formatDate, type ApprovalInboxItem, type User } from '../api'
import { ListTable, type Column } from '../ListTable'

/** Requests waiting for the signed-in approver's decision. */
const COLUMNS: Column<ApprovalInboxItem>[] = [
  {
    key: 'request',
    label: 'Request',
    render: (a) => (
      <>
        <Link to={`/tickets/${a.ticket.number}`}>{a.ticket.title}</Link>
        <span className="meta">
          <span>{a.ticket.number}</span>
          {a.catalogItem && <span>{a.catalogItem.name}</span>}
        </span>
      </>
    ),
  },
  { key: 'requester', label: 'Requested by', render: (a) => a.requester.name },
  { key: 'step', label: 'Your step', className: 'when', render: (a) => `${a.step} of ${a.steps}` },
  { key: 'waiting', label: 'Waiting since', className: 'when', render: (a) => formatDate(a.waitingSince) },
]

export default function Approvals({ me }: { me: User }) {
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
        <ListTable list="approvals" columns={COLUMNS} rows={items} rowKey={(a) => a.id} me={me} />
      )}
    </section>
  )
}
