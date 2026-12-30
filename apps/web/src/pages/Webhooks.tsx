import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, formatDate } from '../api'
import { ListTable, type Column } from '../ListTable'
import { RULE_TABLE_LABEL } from '../notificationRules'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading } from '../RecordParts'
import type { Webhook } from '../webhooks'

const COLUMNS: Column<Webhook>[] = [
  { key: 'name', label: 'Name', render: (w) => <Link to={`/webhooks/${w.id}`}>{w.name}</Link> },
  { key: 'to', label: 'Sends to', render: (w) => new URL(w.url).host },
  { key: 'about', label: 'About', render: (w) => w.tables.map((t) => RULE_TABLE_LABEL[t]).join(', ') },
  { key: 'status', label: 'Status', render: (w) => (!w.active ? <span className="muted">Off</span> : w.failures ? <span className="error">Failing</span> : 'On') },
  { key: 'last', label: 'Last sent', className: 'when', render: (w) => (w.lastSentAt ? formatDate(w.lastSentAt) : <span className="muted">Not yet</span>), sortValue: (w) => w.lastSentAt },
]

/** Admin: the systems told when records here change. */
export default function Webhooks() {
  const [hooks, setHooks] = useState<Webhook[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api<Webhook[]>('/webhooks')
      .then(setHooks)
      .catch(() => setError('Could not load the webhooks. Reload the page to try again.'))
  }, [])
  return (
    <section>
      <RecordHeader
        title="Webhooks"
        meta="Tell your other systems when records here are added or changed. FlowDesk posts a signed message to an address you choose, within seconds."
        actions={
          <Link className="button" to="/webhooks/new">
            New webhook
          </Link>
        }
      />
      <ErrorLine>{error}</ErrorLine>
      {!hooks && !error && <Loading />}
      {hooks && <ListTable list="webhooks" columns={COLUMNS} rows={hooks} rowKey={(w) => w.id} rowClassName={(w) => (w.active ? undefined : 'inactive')} empty="No webhooks yet. Make one to pass new incidents to another system." />}
    </section>
  )
}
