import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, formatDate, type ApprovalInboxItem } from '../api'
import { ListTable, type Column } from '../ListTable'
import { usePaths } from '../paths'
import { ErrorLine, Loading } from '../RecordParts'
import { RecordHeader } from '../Record'

/** Requests and changes waiting for the signed-in approver's decision. */
const columns = (paths: ReturnType<typeof usePaths>): Column<ApprovalInboxItem>[] => [
  {
    key: 'request',
    label: 'Request or change',
    render: (a) => (
      <>
        {a.ticket && <Link to={paths.ticket(a.ticket.number)}>{a.ticket.title}</Link>}
        {a.change && <Link to={`/changes/${a.change.number}`}>{a.change.title}</Link>}
        <span className="meta">
          <span>{(a.ticket ?? a.change)?.number}</span>
          {a.catalogItem && <span>{a.catalogItem.name}</span>}
          {a.change && (
            <span>
              {a.change.type} change{a.change.plannedStart ? `, planned for ${formatDate(a.change.plannedStart)}` : ''}
            </span>
          )}
        </span>
      </>
    ),
  },
  { key: 'requester', label: 'Requested by', render: (a) => a.requester.name },
  { key: 'step', label: 'Your step', className: 'when', render: (a) => (a.change ? 'Board' : `${a.step} of ${a.steps}`), sortValue: (a) => a.step },
  { key: 'waiting', label: 'Waiting since', className: 'when', render: (a) => formatDate(a.waitingSince), sortValue: (a) => a.waitingSince },
]

export default function Approvals() {
  const [items, setItems] = useState<ApprovalInboxItem[] | null>(null)
  const [error, setError] = useState('')
  const paths = usePaths()

  useEffect(() => {
    api<ApprovalInboxItem[]>('/approvals')
      .then(setItems)
      .catch(() => setError('Could not load your approvals'))
  }, [])

  return (
    <section>
      <RecordHeader title="Approvals" meta="Requests and changes waiting for your decision." />
      <ErrorLine>{error}</ErrorLine>
      {!items && !error && <Loading />}
      {items && items.length === 0 && <p className="empty">Nothing is waiting for you</p>}
      {items && items.length > 0 && (
        <ListTable list="approvals" columns={columns(paths)} rows={items} rowKey={(a) => a.id} />
      )}
    </section>
  )
}
