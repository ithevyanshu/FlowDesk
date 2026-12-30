import { useEffect, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Link } from '../nav/Link'
import { TrendChart } from '../TrendChart'
import { WidgetGrid, type Widget } from '../WidgetGrid'
import { DashboardPicker } from '../DashboardPicker'
import { dashboardAddress, getHomepage, getSetting, layoutKey, loadCustomWidgets, loadDashboards, loadUserSettings, saveCustomWidgets, saveDashboards, setHomepage, setSetting, type Dashboards } from '../dashboards'
import { BuiltInWidgetEditor } from '../BuiltInWidgetEditor'
import { CustomWidgetView, WidgetBuilder, type CustomWidgetDef } from '../CustomWidget'
import { ProblemState, type ProblemListItem } from '../problems'
import { homeWidgets, loadHrMe, readyDashboards, seesDeskFigures } from '../homeWidgets'
import type { HrMe } from '../hr'
import { House, Pencil } from 'lucide-react'
import {
  api,
  can,
  formatDate,
  type Group,
  type Page,
  type Priority,
  type ReportSummary,
  type SlaOutcome,
  STATUS_LABEL,
  type TicketListItem,
  type TicketStatus,
  type User,
} from '../api'
import { ErrorLine, Loading } from '../RecordParts'

const OPEN_STATUSES: TicketStatus[] = ['new', 'pending_approval', 'assigned', 'in_progress', 'on_hold']
const OPEN = OPEN_STATUSES.join(',')
const PRIORITIES: Priority[] = ['P1', 'P2', 'P3', 'P4']
const PRIORITY_NAME: Record<Priority, string> = { P1: 'Critical', P2: 'High', P3: 'Moderate', P4: 'Low' }

/** How many tickets the caller can see for a filter. The list API already limits requesters to their own. */
const count = (filter: Record<string, string>) =>
  api<Page<TicketListItem>>(`/tickets?${new URLSearchParams({ ...filter, pageSize: '1' })}`).then((p) => p.total)

const listLink = (filter: Record<string, string>) => `/tickets?${new URLSearchParams(filter)}`

type Range = 'today' | '7d' | '30d' | '90d' | 'all' | 'custom'
const RANGES: { value: Range; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'all', label: 'All time' },
  { value: 'custom', label: 'Custom' },
]

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const daysAgo = (n: number) => {
  const d = startOfDay(new Date())
  d.setDate(d.getDate() - n)
  return d
}
/** `YYYY-MM-DD` from a date input, as local midnight. */
const fromInput = (v: string) => {
  const [y, m, d] = v.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** The created-date filter a range stands for, as API query values. */
function rangeFilter(range: Range, from: string, to: string): Record<string, string> {
  const start = { today: daysAgo(0), '7d': daysAgo(6), '30d': daysAgo(29), '90d': daysAgo(89) }[range as 'today']
  if (start) return { from: start.toISOString() }
  if (range !== 'custom') return {}
  const f: Record<string, string> = {}
  if (from) f.from = fromInput(from).toISOString()
  if (to) {
    const end = fromInput(to)
    end.setDate(end.getDate() + 1) // the whole of the last day
    f.to = end.toISOString()
  }
  return f
}

const day = (d: Date) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long' }).format(d)
function rangeNote(range: Range, from: string, to: string) {
  if (range === 'all') return null
  if (range === 'today') return 'Counting tickets opened today'
  if (range !== 'custom') return `Counting tickets opened since ${day(daysAgo({ '7d': 6, '30d': 29, '90d': 89 }[range]))}`
  if (from && to) return `Counting tickets opened ${day(fromInput(from))} to ${day(fromInput(to))}`
  if (from) return `Counting tickets opened since ${day(fromInput(from))}`
  if (to) return `Counting tickets opened up to ${day(fromInput(to))}`
  return 'Pick a start or end date'
}

interface Data {
  stats: { label: string; value: number; to: string; note?: string }[]
  byStatus: { status: TicketStatus; value: number }[]
  byPriority: { priority: Priority; value: number }[]
  byGroup: { id: string; name: string; value: number }[] | null
  recent: TicketListItem[]
  approvals: number | null
  /** The newest open problems, for people who may see problems. */
  problems: Page<ProblemListItem> | null
  /** Desk performance: SLA outcomes and the opened/resolved trend. Staff only. */
  report: ReportSummary | null
  /** The created-date filter these figures were counted with; links carry it on. */
  dates: Record<string, string>
}

/** The widgets made of the desk's figures, besides its number tiles. */
const DESK_WIDGETS = ['flow', 'priority', 'group', 'recent', 'problems', 'trend', 'sla']
/** What the service desk's dashboard starts with, after those. */
const MAIN_EXTRAS = ['forecast', 'pipeline', 'win-rate', 'quiet', 'follow-ups']

/** Waits for the user's saved dashboards and widgets before showing them. */
export default function Dashboard({ user }: { user: User }) {
  const [ready, setReady] = useState<{ userId: string; error: boolean; hr: HrMe | null } | null>(null)
  useEffect(() => {
    let cancelled = false
    Promise.all([loadHrMe(user), loadUserSettings(user.id)])
      .then(([hr]) => !cancelled && setReady({ userId: user.id, error: false, hr }))
      .catch(() => !cancelled && setReady({ userId: user.id, error: true, hr: null }))
    return () => {
      cancelled = true
    }
  }, [user])
  if (ready?.userId !== user.id) return <Loading />
  if (ready.error) return <ErrorLine>Could not load your dashboards. Reload the page to try again.</ErrorLine>
  return <DashboardView user={user} hr={ready.hr} />
}

/** The dashboard the address names, or the one last opened. Every figure links to what's behind it. */
function DashboardView({ user, hr }: { user: User; hr: HrMe | null }) {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const staff = seesDeskFigures(user)
  const { id } = useParams()
  const { state } = useLocation()
  const navigate = useNavigate()
  // Saved dashboards: which widgets each shows. The layout can only change in edit mode.
  const ready = [...(staff ? [{ id: 'main', name: 'Service desk', widgets: [] as string[] }] : []), ...readyDashboards(user)]
  const [saved, setBoards] = useState<Dashboards>(() => loadDashboards(ready))
  const [editing, setEditing] = useState(!!(state as { edit?: boolean } | null)?.edit)
  const board = saved.list.find((d) => d.id === (id ?? saved.active)) ?? saved.list[0]
  const boards = { ...saved, active: board.id }
  const updateBoards = (next: Dashboards) => {
    setBoards(next)
    saveDashboards(next)
    // A deleted dashboard can't stay the homepage.
    if (!next.list.some((d) => d.id === board.id) && homepage?.split('?')[0] === dashboardAddress(board.id)) makeHomepage(null)
    if (next.active !== board.id) void navigate(dashboardAddress(next.active))
  }
  const [homepage, setHome] = useState(getHomepage)
  const makeHomepage = (address: string | null) => {
    setHomepage(address)
    setHome(address)
  }
  // Someone editing may add any of them.
  const needsDesk = staff && (editing || (board.widgets ? board.widgets.some((w) => w.startsWith('stat:') || DESK_WIDGETS.includes(w)) : board.id === 'main'))
  const isHome = homepage === dashboardAddress(board.id)
  const [params, setParams] = useSearchParams()
  const range = (params.get('range') as Range | null) ?? 'all'
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const dates = rangeFilter(range, from, to)
  const datesKey = JSON.stringify(dates)
  const setRange = (next: Partial<{ range: Range; from: string; to: string }>) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(next)) {
      if (v && v !== 'all') p.set(k, v)
      else p.delete(k)
    }
    if (next.range && next.range !== 'custom') {
      p.delete('from')
      p.delete('to')
    }
    setParams(p, { replace: true })
  }
  const [today] = useState(() => new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()))

  // The desk's figures come together; a dashboard without them doesn't wait for them.
  useEffect(() => {
    if (!needsDesk) return
    let cancelled = false
    const dated = JSON.parse(datesKey) as Record<string, string>
    const statFilters: { label: string; filter: Record<string, string>; note?: string }[] = [
      { label: 'Open tickets', filter: { status: OPEN } },
      { label: 'Assigned to you', filter: { status: OPEN, assignee: 'me' } },
      { label: 'Unassigned in your groups', filter: { status: OPEN, group: 'mine', assignee: 'none' } },
      { label: 'Critical and high', filter: { status: OPEN, priority: 'P1,P2' }, note: 'P1 and P2, still open' },
    ]

    const load = async () => {
      const groups = await api<Group[]>('/groups')
      const [stats, byStatus, byPriority, byGroup, recent, approvals, report, problems] = await Promise.all([
        Promise.all(statFilters.map((s) => count({ ...s.filter, ...dated }))),
        Promise.all(OPEN_STATUSES.map((s) => count({ status: s, ...dated }))),
        Promise.all(PRIORITIES.map((p) => count({ status: OPEN, priority: p, ...dated }))),
        Promise.all(groups.map((g) => count({ status: OPEN, group: g.id, ...dated }))),
        api<Page<TicketListItem>>(`/tickets?${new URLSearchParams({ pageSize: '6', ...dated })}`),
        user.roles.includes('approver') ? api<unknown[]>('/approvals').then((a) => a.length) : null,
        api<ReportSummary>(`/reports/summary?${new URLSearchParams(dated)}`),
        // Every open problem, whatever the dates: an old cause still raises new tickets.
        can(user, 'problems', 'read') ? api<Page<ProblemListItem>>('/problems?state=open&sort=incidents&dir=desc&pageSize=6') : null,
      ])
      if (cancelled) return
      setData({
        stats: statFilters.map((s, i) => ({ label: s.label, value: stats[i], to: listLink({ ...s.filter, ...dated }), note: s.note })),
        byStatus: OPEN_STATUSES.map((status, i) => ({ status, value: byStatus[i] })),
        byPriority: PRIORITIES.map((priority, i) => ({ priority, value: byPriority[i] })),
        byGroup: groups.map((g, i) => ({ id: g.id, name: g.name, value: byGroup[i] })).sort((a, b) => b.value - a.value),
        recent: recent.items,
        approvals,
        report,
        problems,
        dates: dated,
      })
    }
    load().catch(() => !cancelled && setError('Could not load the dashboard'))
    return () => {
      cancelled = true
    }
  }, [needsDesk, user, datesKey])

  const [customs, setCustoms] = useState<CustomWidgetDef[]>(() => loadCustomWidgets())
  // true for a new widget, or the widget being changed
  const [building, setBuilding] = useState<boolean | CustomWidgetDef>(false)
  // A built-in widget being edited, and the built-in a new widget will replace.
  const [editingBuiltIn, setEditingBuiltIn] = useState<string | null>(null)
  const [replacing, setReplacing] = useState<string | null>(null)
  const [titles, setTitles] = useState<Record<string, string>>(() => getSetting<Record<string, string>>('widgetTitles') ?? {})
  const T = (id: string, fallback: string) => titles[id] ?? fallback
  const desk = data ? widgets(data, T) : []
  const extras = homeWidgets(user, hr, T)
  const originals = [...(data ? widgets(data) : []), ...homeWidgets(user, hr)]
  const custom: Widget[] = customs.map((def) => ({ id: def.id, title: def.title, defaultW: def.kind === 'number' ? 15 : 30, minW: 10, content: <CustomWidgetView def={def} dates={dates} /> }))
  const all = [...desk, ...extras, ...custom]
  const pick = (ids: string[]) => ids.map((w) => all.find((x) => x.id === w)).filter((w): w is Widget => !!w)
  // One of FlowDesk's own that's as it came; made widgets are added by hand.
  const shown = board.widgets ? pick(board.widgets) : board.id === 'main' ? [...desk, ...pick(MAIN_EXTRAS)] : pick(ready.find((d) => d.id === board.id)?.widgets ?? [])
  const groupOf = (w: Widget) => ('group' in w ? String(w.group) : desk.includes(w) ? 'Service desk' : 'Made by you')
  const waiting = needsDesk && !data
  // The dates count for tickets on the desk's widgets and the ones people make.
  const dated = staff && (needsDesk || shown.some((w) => custom.includes(w)))
  const setBoardWidgets = (ids: string[]) => updateBoards({ ...boards, list: boards.list.map((d) => (d.id === board.id ? { ...d, widgets: ids } : d)) })

  const setTitle = (widget: string, title: string | null) => {
    const next = { ...titles }
    if (title) next[widget] = title
    else delete next[widget]
    setTitles(next)
    setSetting('widgetTitles', next)
  }

  return (
    <section className="dashboard">
      <div className="toolbar">
        <div>
          <DashboardPicker
            dashboards={boards}
            onChange={updateBoards}
            editing={editing}
            setEditing={setEditing}
            available={all.filter((w) => !shown.includes(w)).map((w) => ({ id: w.id, title: w.title, group: groupOf(w) }))}
            deleted={ready.filter((r) => !boards.list.some((d) => d.id === r.id)).map(({ id, name }) => ({ id, name }))}
            onAdd={(id) => setBoardWidgets([...shown.map((w) => w.id), id])}
            customIds={customs.map((c) => c.id)}
            onCreate={staff ? () => setBuilding(true) : undefined}
            onDeleteWidget={(id) => {
              const next = customs.filter((c) => c.id !== id)
              setCustoms(next)
              saveCustomWidgets(next)
            }}
          />
          {building && (
            <WidgetBuilder
              key={building === true ? 'new' : building.id}
              initial={building === true ? undefined : building}
              onClose={() => {
                setBuilding(false)
                setReplacing(null)
              }}
              onSave={(def) => {
                const changing = customs.some((c) => c.id === def.id)
                const next = changing ? customs.map((c) => (c.id === def.id ? def : c)) : [...customs, def]
                setCustoms(next)
                saveCustomWidgets(next)
                if (!changing) {
                  const ids = shown.map((w) => w.id)
                  // A widget started from a built-in one takes its place; others go at the end.
                  setBoardWidgets(replacing && ids.includes(replacing) ? ids.map((x) => (x === replacing ? def.id : x)) : [...ids, def.id])
                }
                setBuilding(false)
                setReplacing(null)
              }}
            />
          )}
          {editingBuiltIn && (
            <BuiltInWidgetEditor
              key={editingBuiltIn}
              original={originals.find((w) => w.id === editingBuiltIn)?.title ?? ''}
              title={all.find((w) => w.id === editingBuiltIn)?.title ?? ''}
              starter={data ? starterFor(editingBuiltIn, data) : undefined}
              onClose={() => setEditingBuiltIn(null)}
              onRename={(title) => {
                setTitle(editingBuiltIn, title)
                setEditingBuiltIn(null)
              }}
              onCustomise={(def) => {
                setReplacing(editingBuiltIn)
                setEditingBuiltIn(null)
                setBuilding(def)
              }}
            />
          )}
          <p className="muted dash-date">{today}</p>
        </div>
        {!editing && (
          <div className="dash-actions">
            <button className="secondary" aria-pressed={isHome} title={isHome ? 'FlowDesk opens here. Press to go back to its own choice.' : 'Open FlowDesk here from now on'} onClick={() => makeHomepage(isHome ? null : dashboardAddress(board.id))}>
              <House size={16} strokeWidth={1.5} />
              {isHome ? 'Your homepage' : 'Set as homepage'}
            </button>
            <button className="secondary" onClick={() => setEditing(true)}>
              <Pencil size={16} strokeWidth={1.5} />
              Edit
            </button>
            {board.id === 'crm' ? (
              can(user, 'deals', 'create') && (
                <Link className="button" to="/crm/deals/new">
                  New deal
                </Link>
              )
            ) : board.id === 'hr' ? (
              hr?.number && (
                <Link className="button" to="/hr/leave">
                  Ask for leave
                </Link>
              )
            ) : (
              <>
                {can(user, 'requests', 'create') && (
                  <Link className="button secondary" to="/requests/new">
                    New request
                  </Link>
                )}
                {can(user, 'incidents', 'create') && (
                  <Link className="button" to="/incidents/new">
                    New incident
                  </Link>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {dated && <div className="range-bar">
        <div className="tabs" role="tablist" aria-label="Date range">
          {RANGES.map((r) => (
            <button key={r.value} role="tab" aria-selected={range === r.value} className={range === r.value ? 'tab active' : 'tab'} onClick={() => setRange({ range: r.value })}>
              {r.label}
            </button>
          ))}
        </div>
        {range === 'custom' && (
          <div className="range-dates">
            <label>
              From
              <input type="date" value={from} max={to || undefined} onChange={(e) => setRange({ from: e.target.value })} />
            </label>
            <label>
              To
              <input type="date" value={to} min={from || undefined} onChange={(e) => setRange({ to: e.target.value })} />
            </label>
          </div>
        )}
        {rangeNote(range, from, to) && <span className="muted range-note">{rangeNote(range, from, to)}</span>}
      </div>}

      <ErrorLine>{error}</ErrorLine>
      {waiting && !error && <Loading />}

      {!waiting && shown.length > 0 && (
        <WidgetGrid
          key={board.id}
          storageKey={layoutKey(board.id)}
          widgets={shown}
          editing={editing}
          onRemove={(id) => setBoardWidgets(shown.filter((w) => w.id !== id).map((w) => w.id))}
          onEdit={(id) => {
            const def = customs.find((c) => c.id === id)
            return def ? () => setBuilding(def) : () => setEditingBuiltIn(id)
          }}
        />
      )}
      {!waiting && !shown.length && (
        <div className="panel dash-empty">
          <p>This dashboard has no widgets yet</p>
          {editing ? (
            <p className="muted">Use Add widget above to put figures and charts on it</p>
          ) : (
            <button className="secondary" onClick={() => setEditing(true)}>
              Add widgets
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/**
 * Open tickets at each stage of the flow, in flow order: the dashboard's main chart.
 * Columns share one hue (one series); the busiest stage carries the accent.
 */
function FlowChart({ rows, dates }: { rows: { status: TicketStatus; value: number }[]; dates: Record<string, string> }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  const busiest = rows.reduce((a, b) => (b.value > a.value ? b : a), rows[0])
  const total = rows.reduce((n, r) => n + r.value, 0)
  return (
    <>
      <div className="flow-chart" role="img" aria-label={rows.map((r) => `${STATUS_LABEL[r.status]}: ${r.value}`).join(', ')}>
        {rows.map((r) => (
          <Link
            key={r.status}
            to={listLink({ status: r.status, ...dates })}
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
function widgets(data: Data, T: (id: string, fallback: string) => string = (_, f) => f): Widget[] {
  // Stat tiles share one row equally, however many this user has.
  const statW = 60 / (data.stats.length + (data.approvals !== null ? 1 : 0))
  const stats: Widget[] = data.stats.map((s) => ({
    id: `stat:${s.label}`,
    title: T(`stat:${s.label}`, s.label),
    defaultW: statW,
    content: <Stat label={T(`stat:${s.label}`, s.label)} value={s.value} to={s.to} note={s.note} />,
  }))
  if (data.approvals !== null)
    stats.push({
      id: 'stat:approvals',
      title: T('stat:approvals', 'Approvals waiting'),
      defaultW: statW,
      content: <Stat label={T('stat:approvals', 'Approvals waiting')} value={data.approvals} to="/approvals" note="Requests you need to decide" />,
    })

  const panels: Widget[] = [
    {
      id: 'flow',
      title: T('flow', 'Open tickets along the flow'),
      defaultW: 40,
      minW: 20,
      content: (
        <article className="panel">
          <h2>{T('flow', 'Open tickets along the flow')}</h2>
          <FlowChart rows={data.byStatus} dates={data.dates} />
        </article>
      ),
    },
    {
      id: 'priority',
      title: T('priority', 'Open by priority'),
      defaultW: 20,
      minW: 15,
      content: (
        <article className="panel">
          <h2>{T('priority', 'Open by priority')}</h2>
          <BarList
            rows={data.byPriority.map((p) => ({
              key: p.priority,
              label: (
                <>
                  <span className={`prio ${p.priority}`}>{p.priority}</span> {PRIORITY_NAME[p.priority]}
                </>
              ),
              value: p.value,
              to: listLink({ status: OPEN, priority: p.priority, ...data.dates }),
            }))}
          />
        </article>
      ),
    },
    {
      id: 'recent',
      title: T('recent', 'Latest tickets'),
      defaultW: 40,
      minW: 20,
      content: (
        <article className="panel">
          <div className="panel-head">
            <h2>{T('recent', 'Latest tickets')}</h2>
            <Link to={listLink({ status: '', ...data.dates })}>See all</Link>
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
      title: T('group', 'Open by group'),
      defaultW: 20,
      minW: 15,
      content: (
        <article className="panel">
          <h2>{T('group', 'Open by group')}</h2>
          <BarList rows={data.byGroup.map((g) => ({ key: g.id, label: g.name, value: g.value, to: listLink({ status: OPEN, group: g.id, ...data.dates }) }))} />
        </article>
      ),
    })
  if (data.problems)
    panels.push({
      id: 'problems',
      title: T('problems', 'Open problems'),
      defaultW: 40,
      minW: 20,
      content: (
        <article className="panel">
          <div className="panel-head">
            <h2>{T('problems', 'Open problems')}</h2>
            <Link to="/problems">{data.problems.total > data.problems.items.length ? `See all ${data.problems.total}` : 'See all'}</Link>
          </div>
          {data.problems.items.length ? (
            <ul className="recent">
              {data.problems.items.map((p) => (
                <li key={p.id}>
                  <Link to={`/problems/${p.number}`} className="recent-row">
                    <span className="num">{p.number}</span>
                    <span className="recent-title">{p.title}</span>
                    <ProblemState status={p.status} />
                    <span className="when">{p.incidentCount === 1 ? '1 incident' : `${p.incidentCount} incidents`}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No open problems</p>
          )}
        </article>
      ),
    })
  if (data.report) {
    const r = data.report
    panels.push(
      {
        id: 'trend',
        title: T('trend', 'Opened and resolved'),
        defaultW: 40,
        minW: 25,
        content: (
          <article className="panel">
            <h2>{T('trend', 'Opened and resolved')}</h2>
            <TrendChart summary={r} />
            <p className="muted trend-note">
              {resolutionNote(r.resolution)}
            </p>
          </article>
        ),
      },
      {
        id: 'sla',
        title: T('sla', 'SLA performance'),
        defaultW: 20,
        minW: 15,
        content: (
          <article className="panel">
            <h2>{T('sla', 'SLA performance')}</h2>
            <SlaRow label="First response" outcome={r.sla.response} />
            <SlaRow label="Resolution" outcome={r.sla.resolution} />
            <div className="sla-now">
              <Link to={listLink({ status: OPEN, sla: 'at_risk' })} className={r.atRisk ? 'sla-flag warn' : 'sla-flag'}>
                <span className="sla-flag-n">{r.atRisk}</span> at risk now
              </Link>
              <Link to={listLink({ status: OPEN, sla: 'breached' })} className={r.breachedOpen ? 'sla-flag breach' : 'sla-flag'}>
                <span className="sla-flag-n">{r.breachedOpen}</span> breached and still open
              </Link>
            </div>
          </article>
        ),
      },
    )
  }
  return [...stats, ...panels]
}

/** How long resolution took, in words that suit how many tickets there are. */
function resolutionNote({ resolved, medianHours, p90Hours }: ReportSummary['resolution']) {
  if (medianHours === null || p90Hours === null) return 'None of these tickets is resolved yet.'
  if (resolved === 1) return `The one resolved ticket took ${duration(medianHours)}, counting all hours.`
  if (resolved < 10) return `Half of the ${resolved} resolved took ${duration(medianHours)} or less, counting all hours.`
  return `Half were resolved within ${duration(medianHours)}, and 9 in 10 within ${duration(p90Hours)}, counting all hours.`
}

/** Hours as "40 min", "3.5 h" or "2.1 days". */
function duration(hours: number) {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`
  return `${Math.round((hours / 24) * 10) / 10} days`
}

/** One SLA clock: the share met, and the counts behind it. */
function SlaRow({ label, outcome }: { label: string; outcome: SlaOutcome }) {
  const { met, breached, running, compliance } = outcome
  return (
    <div className="sla-row">
      <span className="sla-row-label">{label}</span>
      <span className="sla-row-value">{compliance === null ? 'No outcome yet' : `${compliance}% met`}</span>
      <span className="sla-row-meter" aria-hidden="true">
        {met + breached > 0 && (
          <>
            <span className="met" style={{ flexGrow: met }} />
            <span className="breached" style={{ flexGrow: breached }} />
          </>
        )}
      </span>
      <span className="sla-row-note">
        {met} met, {breached} breached{running ? `, ${running} still running` : ''}
      </span>
    </div>
  )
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

/**
 * The filter a built-in widget stands for, as a starting point for the user's own widget.
 * Number tiles carry their ticket-list link, so their filter is read back from it.
 */
function starterFor(id: string, data: Data): CustomWidgetDef | undefined {
  const base: CustomWidgetDef = { id: '', title: '', kind: 'number', status: 'open', priority: '', type: '', assignee: '', group: '', by: 'priority' }
  if (id === 'flow') return { ...base, kind: 'breakdown', by: 'status' }
  if (id === 'priority') return { ...base, kind: 'breakdown', by: 'priority' }
  if (id === 'recent') return { ...base, kind: 'list', status: 'all' }
  if (!id.startsWith('stat:') || id === 'stat:approvals') return undefined
  const stat = data.stats.find((s) => `stat:${s.label}` === id)
  if (!stat) return undefined
  const q = new URLSearchParams(stat.to.split('?')[1] ?? '')
  const status = q.get('status') ?? ''
  const priority = q.get('priority') ?? ''
  const assignee = q.get('assignee') ?? ''
  const group = q.get('group') ?? ''
  const type = q.get('type') ?? ''
  return {
    ...base,
    status: status === OPEN ? 'open' : !status ? 'all' : status.includes(',') ? 'open' : status,
    // The builder filters one priority; a tile over several (P1 and P2) starts from all.
    priority: /^P[1-4]$/.test(priority) ? (priority as CustomWidgetDef['priority']) : '',
    assignee: assignee === 'me' || assignee === 'none' ? assignee : '',
    group: group === 'mine' ? 'mine' : '',
    type: type === 'incident' || type === 'service_request' ? type : '',
  }
}
