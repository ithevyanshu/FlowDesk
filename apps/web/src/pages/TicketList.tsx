import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, can, formatDate, isStaff, type Page, readsTickets, SLA_LABEL, STATUS_LABEL, type TicketListItem, type TicketType, TYPE_LABEL, type User } from '../api'
import { ticketFilterFields } from '../filterFields'
import { ListTable, type Column } from '../ListTable'
import { useOpenSysId } from '../search'
import { RecordHeader, type RelatedLink } from '../Record'
import { customColumns, useFields, type TableInfo } from '../fields'
import { ExportButton } from '../ExportButton'
import { ErrorLine, Loading } from '../RecordParts'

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

/** What each list is called, and where its New button goes. */
const LISTS = {
  incident: { staff: 'Incidents', mine: 'My incidents', newLabel: 'Report an incident', newTo: '/incidents/new' },
  service_request: { staff: 'Service requests', mine: 'My requests', newLabel: 'Request something', newTo: '/requests/new' },
} as const

/** The list's filters as the export takes them: the same default view, without the type. */
function exportQuery(params: URLSearchParams) {
  const query = new URLSearchParams(params)
  if (!query.has('status')) query.set('status', OPEN)
  query.delete('type')
  return query
}

/**
 * A ticket list. `type` fixes it to incidents (/incidents) or requests (/requests);
 * without it (/tickets) it lists both.
 */
export default function TicketList({ user, type }: { user: User; type?: TicketType }) {
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<Page<TicketListItem> | null>(null)
  const [error, setError] = useState('')
  const status = params.get('status') ?? OPEN
  const page = Number(params.get('page') ?? 1)
  const { info: incidents } = useFields('incidents')
  const { info: requests } = useFields('requests')
  // Both kinds together: what either has, without the columns admins added to one of them.
  const both = useMemo(() => {
    const own = [...(incidents?.fields ?? []), ...(requests?.fields ?? [])].filter((f) => f.builtIn)
    return { label: 'Tickets', states: [], fields: [...new Map(own.map((f) => [f.key, f])).values()] }
  }, [incidents, requests])
  const added = type === 'incident' ? incidents : type === 'service_request' ? requests : both
  const openSysId = useOpenSysId()
  const sort = params.get('sort') ? { key: params.get('sort')!, dir: params.get('dir') === 'desc' ? ('desc' as const) : ('asc' as const) } : null

  useEffect(() => {
    const query = new URLSearchParams(params)
    if (!query.has('status')) query.set('status', OPEN)
    if (type) query.set('type', type)
    // An empty filter means "any": leave it out rather than send an empty value.
    for (const [key, value] of [...query]) if (!value) query.delete(key)
    let cancelled = false
    api<Page<TicketListItem>>(`/tickets?${query}`)
      .then((d) => !cancelled && setData(d))
      .catch(() => !cancelled && setError('Could not load tickets.'))
    return () => {
      cancelled = true
    }
  }, [params, type])

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) next.set(k, v)
    if (!('page' in changes)) next.delete('page')
    setParams(next)
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <section>
      <RecordHeader
        title={type ? (readsTickets(user) ? LISTS[type].staff : LISTS[type].mine) : readsTickets(user) ? 'All tickets' : 'My tickets'}
        meta={data ? `${data.total} ${data.total === 1 ? 'ticket' : 'tickets'} in this view` : undefined}
        actions={
          <>
            {type && <ExportButton table={type === 'incident' ? 'incidents' : 'requests'} query={exportQuery(params)} />}
            {(type ? [type] : (['incident', 'service_request'] as const))
              .filter((t) => can(user, t === 'incident' ? 'incidents' : 'requests', 'create'))
              .map((t, i, all) => (
                <Link key={t} className={all.length > 1 && i === 0 ? 'button secondary' : 'button'} to={LISTS[t].newTo}>
                  {LISTS[t].newLabel}
                </Link>
              ))}
          </>
        }
        related={related(user, type)}
      />
      {params.get('group') && params.get('group') !== 'mine' && (
        <p className="filter-note">
          Showing one group’s tickets.{' '}
          <button type="button" className="link" onClick={() => update({ group: '' })}>
            Show all groups
          </button>
        </p>
      )}
      {params.get('requester') && params.get('requester') !== 'me' && (
        <p className="filter-note">
          Showing one person’s tickets.{' '}
          <button type="button" className="link" onClick={() => update({ requester: '' })}>
            Show everyone’s
          </button>
        </p>
      )}

      {(params.get('company') || params.get('contact')) && (
        <p className="filter-note">
          Showing one {params.get('company') ? 'company' : 'contact'}’s tickets.{' '}
          <button type="button" className="link" onClick={() => update({ company: '', contact: '' })}>
            Show everyone’s
          </button>
        </p>
      )}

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
        {!type && (
          <select aria-label="Type" value={params.get('type') ?? ''} onChange={(e) => update({ type: e.target.value })}>
            <option value="">All types</option>
            {can(user, 'incidents', 'read') && <option value="incident">Incidents</option>}
            {can(user, 'requests', 'read') && <option value="service_request">Service requests</option>}
          </select>
        )}
        <input
          type="search"
          aria-label="Search"
          placeholder="Search number, title or Sys ID"
          defaultValue={params.get('q') ?? ''}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            const value = e.currentTarget.value
            // A pasted Sys ID opens its record; anything else searches the list.
            void openSysId(value).then((opened) => !opened && update({ q: value }))
          }}
        />
      </div>

      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data && (
        <ListTable
          list={type === 'incident' ? 'incidents' : type === 'service_request' ? 'requests' : 'tickets'}
          columns={ticketColumns(user, added)}
          rows={data.items}
          rowKey={(t) => t.id}
          sort={sort}
          onSortChange={(next) => update({ sort: next.key, dir: next.dir })}
          filter={params.get('filter')}
          onFilterChange={(filter) => update({ filter })}
          filterFields={ticketFilterFields(user, type, added)}
          empty="No tickets in this view"
        />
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

/** Incidents, requests and the combined list lead to each other. */
function related(user: User, type?: TicketType): RelatedLink[] {
  const links: RelatedLink[] = []
  if (type !== 'incident' && can(user, 'incidents', 'read')) links.push({ to: '/incidents', label: 'Incidents' })
  if (type !== 'service_request' && can(user, 'requests', 'read')) links.push({ to: '/requests', label: 'Service requests' })
  if (type) links.push({ to: '/tickets', label: 'All tickets' })
  if (type === 'service_request' && can(user, 'catalog', 'write')) links.push({ to: '/catalog', label: 'Service catalog' })
  if (type === 'incident' && can(user, 'categories', 'write')) links.push({ to: '/categories', label: 'Categories' })
  if (can(user, 'knowledge', 'read')) links.push({ to: '/kb', label: 'Knowledge base' })
  return links
}

/** Every column a ticket list can show; requester and SLA columns are the desk's. */
function ticketColumns(user: User, added?: TableInfo): Column<TicketListItem>[] {
  const staff = readsTickets(user)
  return [
    { key: 'number', label: 'Number', className: 'num', render: (t) => <Link to={`/tickets/${t.number}`}>{t.number}</Link> },
    {
      key: 'title',
      label: 'Title',
      render: (t) => (
        <>
          {t.title}
          <span className="meta">
            <span>{TYPE_LABEL[t.type]}</span>
            {t.categoryName && <span>{t.categoryName}</span>}
          </span>
        </>
      ),
    },
    { key: 'type', label: 'Type', render: (t) => TYPE_LABEL[t.type], default: false },
    { key: 'category', label: 'Category', render: (t) => t.categoryName ?? <span className="muted">Not set</span>, default: false },
    { key: 'priority', label: 'Priority', render: (t) => <span className={`prio ${t.priority}`}>{t.priority}</span> },
    { key: 'status', label: 'Status', render: (t) => <span className={`state ${t.status}`}>{STATUS_LABEL[t.status]}</span> },
    ...(staff ? [{ key: 'requester', label: 'Requester', render: (t: TicketListItem) => t.requesterName }] : []),
    ...(can(user, 'companies', 'read') ? [{ key: 'company', label: 'Company', render: (t: TicketListItem) => t.companyName ?? <span className="muted">None</span> }] : []),
    ...(can(user, 'contacts', 'read') ? [{ key: 'contact', label: 'Contact', render: (t: TicketListItem) => t.contactName ?? <span className="muted">None</span>, default: false }] : []),
    { key: 'group', label: 'Assignment group', render: (t) => t.groupName ?? <span className="muted">None</span>, default: false },
    { key: 'assignee', label: 'Assigned to', render: (t) => t.assigneeName ?? t.groupName ?? <span className="muted">Unassigned</span> },
    { key: 'opened', label: 'Opened', className: 'when', render: (t) => formatDate(t.createdAt) },
    { key: 'updated', label: 'Updated', className: 'when', render: (t) => formatDate(t.updatedAt), default: false },
    ...(staff
      ? [
          {
            key: 'sla',
            label: 'Resolve by',
            className: 'when',
            render: (t: TicketListItem) =>
              t.sla ? (
                <span className={`sla-due ${t.sla.state}`} title={SLA_LABEL[t.sla.state]}>
                  {t.sla.state === 'met' ? 'Met' : formatDate(t.sla.dueAt)}
                </span>
              ) : (
                <span className="muted">None</span>
              ),
          },
          { key: 'slaState', label: 'SLA stage', render: (t: TicketListItem) => (t.sla ? SLA_LABEL[t.sla.state] : <span className="muted">None</span>), default: false },
        ]
      : []),
    ...customColumns<TicketListItem>(added),
  ]
}
