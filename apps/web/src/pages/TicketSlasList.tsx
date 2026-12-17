import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api, SLA_KIND_LABEL, SLA_LABEL, SLA_STATES, type Page, type TicketSla, type User } from '../api'
import { ListTable } from '../ListTable'
import { RecordHeader } from '../Record'
import { ticketSlaColumns } from '../sla'

/** Every ticket's response and resolution clocks, filterable by stage, clock and definition. */
export default function TicketSlasList({ me }: { me: User }) {
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<Page<TicketSla> | null>(null)
  const [error, setError] = useState('')
  const state = params.get('state') ?? 'on_track,at_risk,paused,breached'
  const kind = params.get('kind') ?? ''
  const type = params.get('type') ?? ''
  const definition = params.get('definition') ?? ''
  const page = Number(params.get('page') ?? 1)

  useEffect(() => {
    const q = new URLSearchParams({ page: String(page) })
    if (state) q.set('state', state)
    if (kind) q.set('kind', kind)
    if (type) q.set('type', type)
    if (definition) q.set('definition', definition)
    api<Page<TicketSla>>(`/ticket-slas?${q}`)
      .then(setData)
      .catch(() => setError('Could not load the ticket SLAs'))
  }, [state, kind, type, definition, page])

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    if (!('page' in changes)) next.delete('page')
    setParams(next)
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const STAGE_SETS: [string, string][] = [
    ['on_track,at_risk,paused,breached', 'Running and breached'],
    ['at_risk', SLA_LABEL.at_risk],
    ['breached', SLA_LABEL.breached],
    ['met', SLA_LABEL.met],
    [SLA_STATES.join(','), 'All'],
  ]

  return (
    <section>
      <RecordHeader
        title="Ticket SLAs"
        meta={data ? `${data.total} clocks` : undefined}
        related={[
          { to: '/slas', label: 'SLA definitions' },
          { to: '/incidents', label: 'Incidents' },
          { to: '/requests', label: 'Service requests' },
        ]}
      />
      <div className="filters">
        <div className="tabs" role="group" aria-label="Stage">
          {STAGE_SETS.map(([value, label]) => (
            <button key={value} type="button" className={state === value ? 'tab active' : 'tab'} aria-pressed={state === value} onClick={() => update({ state: value })}>
              {label}
            </button>
          ))}
        </div>
        <select aria-label="Clock" value={kind} onChange={(e) => update({ kind: e.target.value })}>
          <option value="">Both clocks</option>
          <option value="response">{SLA_KIND_LABEL.response}</option>
          <option value="resolution">{SLA_KIND_LABEL.resolution}</option>
        </select>
        <select aria-label="Ticket type" value={type} onChange={(e) => update({ type: e.target.value })}>
          <option value="">Incidents and requests</option>
          <option value="incident">Incidents</option>
          <option value="service_request">Service requests</option>
        </select>
        {definition && (
          <button type="button" className="link" onClick={() => update({ definition: '' })}>
            Showing one definition: show all
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && data.items.length === 0 && <p className="muted">No clocks match.</p>}
      {data && data.items.length > 0 && (
        <ListTable list="ticket-slas" columns={ticketSlaColumns(true)} rows={data.items} rowKey={(s) => s.id} me={me} />
      )}
      {data && pages > 1 && (
        <div className="pager">
          <button className="secondary" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
            Previous
          </button>
          <span>
            Page {page} of {pages}
          </span>
          <button className="secondary" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })}>
            Next
          </button>
        </div>
      )}
    </section>
  )
}

