import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, can, formatMinutes, PRIORITY_LABEL, TYPE_LABEL, type SlaDefinition, type User } from '../api'
import { ListTable, type Column } from '../ListTable'
import { RecordHeader } from '../Record'
import { ExportButton } from '../ExportButton'
import { customColumns, useFields } from '../fields'
import { definitionSchedule } from '../sla'

/** Every SLA definition: the response and resolution targets per priority and ticket type. */
export default function SlaList({ me }: { me: User }) {
  const [definitions, setDefinitions] = useState<SlaDefinition[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<SlaDefinition[]>('/sla-definitions')
      .then(setDefinitions)
      .catch(() => setError('Could not load the SLA definitions'))
  }, [])

  const added = useFields('slas').info
  const columns: Column<SlaDefinition>[] = [
    { key: 'name', label: 'Name', render: (d) => <Link to={`/slas/${d.id}`}>{d.name}</Link> },
    { key: 'type', label: 'Ticket type', render: (d) => (d.ticketType ? TYPE_LABEL[d.ticketType] : 'Both') },
    { key: 'priority', label: 'Priority', render: (d) => <span className={`prio ${d.priority}`} title={PRIORITY_LABEL[d.priority]}>{d.priority}</span> },
    { key: 'response', label: 'First response', render: (d) => formatMinutes(d.responseMinutes), className: 'num' },
    { key: 'resolution', label: 'Resolution', render: (d) => formatMinutes(d.resolutionMinutes), className: 'num' },
    { key: 'schedule', label: 'Counted in', render: definitionSchedule },
    { key: 'warn', label: 'Warn at', render: (d) => `${d.warnAtPercent}%`, default: false },
    {
      key: 'running',
      label: 'Running clocks',
      render: (d) => (d.running ? <Link to={`/ticket-slas?definition=${d.id}&state=on_track,at_risk,paused,breached`}>{d.running}</Link> : <span className="muted">0</span>),
    },
    { key: 'status', label: 'Status', render: (d) => (d.active ? 'Active' : <span className="muted">Inactive</span>) },
    { key: 'description', label: 'Description', render: (d) => <span className="muted">{d.description}</span>, default: false },
    ...customColumns<SlaDefinition>(added),
  ]

  return (
    <section>
      <RecordHeader
        title="SLA definitions"
        meta="The targets a new ticket starts with, by priority and ticket type. A definition for one type wins over one for both. Tickets keep the targets they started with."
        actions={
          <>
            <ExportButton table="slas" />
            {can(me, 'slas', 'create') && (
            <Link className="button" to="/slas/new">
              New definition
            </Link>
            )}
          </>
        }
        related={[
          { to: '/ticket-slas', label: 'Ticket SLAs' },
          { to: '/incidents', label: 'Incidents' },
          { to: '/requests', label: 'Service requests' },
        ]}
      />
      {error && <p className="error">{error}</p>}
      {!definitions && !error && <p className="muted">Loading…</p>}
      {definitions && (
        <ListTable list="sla-definitions" columns={columns} rows={definitions} rowKey={(d) => d.id} me={me} rowClassName={(d) => (d.active ? undefined : 'inactive')} />
      )}
    </section>
  )
}
