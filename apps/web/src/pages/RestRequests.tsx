import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, formatDate } from '../api'
import { ListTable, type Column } from '../ListTable'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading } from '../RecordParts'
import { AUTH_LABEL, type RestRequestRow } from '../restRequests'

const COLUMNS: Column<RestRequestRow>[] = [
  { key: 'name', label: 'Name', render: (r) => <Link to={`/rest-requests/${r.id}`}>{r.name}</Link> },
  { key: 'address', label: 'Address', render: (r) => r.url },
  { key: 'auth', label: 'Sign-in', render: (r) => AUTH_LABEL[r.auth] },
  { key: 'methods', label: 'Methods', className: 'num', render: (r) => r.methods },
  { key: 'description', label: 'Description', render: (r) => r.description, default: false },
  { key: 'last', label: 'Last sent', className: 'when', render: (r) => (r.lastSentAt ? formatDate(r.lastSentAt) : <span className="muted">Not yet</span>), sortValue: (r) => r.lastSentAt },
]

/** Admin: other systems' APIs, and the calls to them. */
export default function RestRequests() {
  const [rows, setRows] = useState<RestRequestRow[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api<RestRequestRow[]>('/rest-requests')
      .then(setRows)
      .catch(() => setError('Could not load the REST requests. Reload the page to try again.'))
  }, [])
  return (
    <section>
      <RecordHeader
        title="REST requests"
        meta="Call other systems from here. Set up an address with the HTTP methods it takes, send one and read the answer, or let an automation rule send it."
        actions={
          <Link className="button" to="/rest-requests/new">
            New REST request
          </Link>
        }
        related={[
          { to: '/notification-rules', label: 'Automation rules' },
          { to: '/webhooks', label: 'Webhooks' },
        ]}
      />
      <ErrorLine>{error}</ErrorLine>
      {!rows && !error && <Loading />}
      {rows && <ListTable list="rest-requests" columns={COLUMNS} rows={rows} rowKey={(r) => r.id} empty="No REST requests yet. Make one for each system you want to call." />}
    </section>
  )
}
