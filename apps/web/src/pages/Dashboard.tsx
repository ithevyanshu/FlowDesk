import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { WidgetGrid, type Widget } from '../WidgetGrid'
import {
  api,
  formatDate,
  isStaff,
  STATUS_LABEL,
  type Group,
  type Page,
  type Priority,
  type TicketListItem,
  type TicketStatus,
  type User,
} from '../api'

const OPEN_STATUSES: TicketStatus[] = ['new', 'pending_approval', 'assigned', 'in_progress', 'on_hold']
const OPEN = OPEN_STATUSES.join(',')
const PRIORITIES: Priority[] = ['P1', 'P2', 'P3', 'P4']
const PRIORITY_NAME: Record<Priority, string> = { P1: 'Critical', P2: 'High', P3: 'Moderate', P4: 'Low' }

/** How many tickets the caller can see for a filter. The list API already limits requesters to their own. */
const count = (filter: Record<string, string>) =>
  api<Page<TicketListItem>>(`/tickets?${new URLSearchParams({ ...filter, pageSize: '1' })}`).then((p) => p.total)

const listLink = (filter: Record<string, string>) => `/tickets?${new URLSearchParams(filter)}`

interface Data {
  stats: { label: string; value: number; to: string; note?: string }[]
  byStatus: { status: TicketStatus; value: number }[]
  byPriority: { priority: Priority; value: number }[]
  byGroup: { id: string; name: string; value: number }[] | null
  recent: TicketListItem[]
  approvals: number | null
}

/** Home: a read of the desk right now. Every figure links to the tickets behind it. */
export default function Dashboard({ user }: { user: User }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const staff = isStaff(user)
  const [today] = useState(() => new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()))

  useEffect(() => {
    let cancelled = false
    const statFilters: { label: string; filter: Record<string, string>; note?: string }[] = staff
      ? [
          { label: 'Open tickets', filter: { status: OPEN } },
          { label: 'Assigned to you', filter: { status: OPEN, assignee: 'me' } },
          { label: 'Unassigned in your groups', filter: { status: OPEN, group: 'mine', assignee: 'none' } },
          { label: 'Critical and high', filter: { status: OPEN, priority: 'P1,P2' }, note: 'P1 and P2, still open' },
        ]
      : [
          { label: 'Your open tickets', filter: { status: OPEN, requester: 'me' } },
          { label: 'Waiting for you', filter: { status: 'resolved', requester: 'me' }, note: 'Resolved, confirm or reopen' },
          { label: 'Closed', filter: { status: 'closed,rejected', requester: 'me' } },
        ]

    const load = async () => {
      const groups = staff ? await api<Group[]>('/groups') : null
      const [stats, byStatus, byPriority, byGroup, recent, approvals] = await Promise.all([
        Promise.all(statFilters.map((s) => count(s.filter))),
        Promise.all(OPEN_STATUSES.map((s) => count({ status: s }))),
        Promise.all(PRIORITIES.map((p) => count({ status: OPEN, priority: p }))),
        groups ? Promise.all(groups.map((g) => count({ status: OPEN, group: g.id }))) : null,
        api<Page<TicketListItem>>('/tickets?pageSize=6'),
        user.roles.includes('approver') ? api<unknown[]>('/approvals').then((a) => a.length) : null,
      ])
      if (cancelled) return
      setData({
        stats: statFilters.map((s, i) => ({ label: s.label, value: stats[i], to: listLink(s.filter), note: s.note })),
        byStatus: OPEN_STATUSES.map((status, i) => ({ status, value: byStatus[i] })),
        byPriority: PRIORITIES.map((priority, i) => ({ priority, value: byPriority[i] })),
        byGroup: groups && byGroup ? groups.map((g, i) => ({ id: g.id, name: g.name, value: byGroup[i] })).sort((a, b) => b.value - a.value) : null,
        recent: recent.items,
        approvals,
      })
    }
    load().catch(() => !cancelled && setError('Could not load the dashboard'))
    return () => {
      cancelled = true
    }
  }, [staff, user.roles])


  return (
    <section className="dashboard">
      <div className="toolbar">
        <div>
          <h1>Service desk</h1>
          <p className="muted dash-date">{today}</p>
        </div>
        <Link className="button" to="/tickets/new">
          New ticket
        </Link>
      </div>

      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}

      {data && <WidgetGrid storageKey={`flowdesk.dashboard.${user.id}`} widgets={widgets(data)} />}
    </section>
  )
}

/**
 * Open tickets at each stage of the flow, in flow order: the dashboard's main chart.
 * Columns share one hue (one series); the busiest stage carries the accent.
 */
function FlowChart({ rows }: { rows: { status: TicketStatus; value: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  const busiest = rows.reduce((a, b) => (b.value > a.value ? b : a), rows[0])
  const total = rows.reduce((n, r) => n + r.value, 0)
  return (
    <>
      <div className="flow-chart" role="img" aria-label={rows.map((r) => `${STATUS_LABEL[r.status]}: ${r.value}`).join(', ')}>
        {rows.map((r) => (
          <Link
            key={r.status}
            to={listLink({ status: r.status })}
            className={`flow-col${r.value && r === busiest ? ' lead' : ''}`}
            title={`${STATUS_LABEL[r.status]}: ${r.value} open ${r.value === 1 ? 'ticket' : 'tickets'}`}
          >
            <span className="flow-value">{r.value}</span>
            <span className="flow-track">
              <span className="flow-bar" style={{ height: `${(r.value / max) * 100}%` }} />
            </span>
            <span className="flow-label">{STATUS_LABEL[r.status]}</span>
          </Link>
        ))}
      </div>
      <p className="muted flow-total">{total === 0 ? 'Nothing open right now' : `${total} open in all`}</p>
    </>
  )
}

function BarList({ rows }: { rows: { key: string; label: ReactNode; value: number; to: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <ul className="bar-list">
      {rows.map((r) => (
        <li key={r.key}>
          <Link to={r.to} className="bar-row" title={`${r.value} open`}>
            <span className="bar-label">{r.label}</span>
            <span className="bar-value">{r.value}</span>
            <span className="bar-track">
              <span className="bar-fill" style={{ width: `${(r.value / max) * 100}%` }} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Every widget on the dashboard. Each is placed, sized and ordered by the grid. */
function widgets(data: Data): Widget[] {
  // Stat tiles share one row equally, however many this user has.
  const statW = 60 / (data.stats.length + (data.approvals !== null ? 1 : 0))
  const stats: Widget[] = data.stats.map((s) => ({
    id: `stat:${s.label}`,
    title: s.label,
    defaultW: statW,
    content: <Stat label={s.label} value={s.value} to={s.to} note={s.note} />,
  }))
  if (data.approvals !== null)
    stats.push({
      id: 'stat:approvals',
      title: 'Approvals waiting',
      defaultW: statW,
      content: <Stat label="Approvals waiting" value={data.approvals} to="/approvals" note="Requests you need to decide" />,
    })

  const panels: Widget[] = [
    {
      id: 'flow',
      title: 'Open tickets along the flow',
      defaultW: 40,
      minW: 20,
      content: (
        <article className="panel">
          <h2>Open tickets along the flow</h2>
          <FlowChart rows={data.byStatus} />
        </article>
      ),
    },
    {
      id: 'priority',
      title: 'Open by priority',
      defaultW: 20,
      minW: 15,
      content: (
        <article className="panel">
          <h2>Open by priority</h2>
          <BarList
            rows={data.byPriority.map((p) => ({
              key: p.priority,
              label: (
                <>
                  <span className={`prio ${p.priority}`}>{p.priority}</span> {PRIORITY_NAME[p.priority]}
                </>
              ),
              value: p.value,
              to: listLink({ status: OPEN, priority: p.priority }),
            }))}
          />
        </article>
      ),
    },
    {
      id: 'recent',
      title: 'Latest tickets',
      defaultW: 40,
      minW: 20,
      content: (
        <article className="panel">
          <div className="panel-head">
            <h2>Latest tickets</h2>
            <Link to="/tickets?status=">See all</Link>
          </div>
          {data.recent.length ? (
            <ul className="recent">
              {data.recent.map((t) => (
                <li key={t.id}>
                  <Link to={`/tickets/${t.number}`} className="recent-row">
                    <span className="num">{t.number}</span>
                    <span className="recent-title">{t.title}</span>
                    <span className={`state ${t.status}`}>{STATUS_LABEL[t.status]}</span>
                    <span className="when">{formatDate(t.createdAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No tickets yet</p>
          )}
        </article>
      ),
    },
  ]
  if (data.byGroup)
    panels.splice(2, 0, {
      id: 'group',
      title: 'Open by group',
      defaultW: 20,
      minW: 15,
      content: (
        <article className="panel">
          <h2>Open by group</h2>
          <BarList rows={data.byGroup.map((g) => ({ key: g.id, label: g.name, value: g.value, to: listLink({ status: OPEN, group: g.id }) }))} />
        </article>
      ),
    })
  return [...stats, ...panels]
}

function Stat({ label, value, to, note }: { label: string; value: number; to: string; note?: string }) {
  return (
    <Link to={to} className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {note && <span className="stat-note">{note}</span>}
    </Link>
  )
}
