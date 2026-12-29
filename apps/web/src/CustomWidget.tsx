import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import {
  api,
  formatDate,
  PRIORITY_LABEL,
  STATUS_LABEL,
  TYPE_LABEL,
  type Page,
  type Priority,
  type TicketListItem,
  type TicketStatus,
  type TicketType,
} from './api'
import { ErrorLine, Loading } from './RecordParts'

const OPEN_STATUSES: TicketStatus[] = ['new', 'pending_approval', 'assigned', 'in_progress', 'on_hold']
const ALL_STATUSES = Object.keys(STATUS_LABEL) as TicketStatus[]
const PRIORITIES: Priority[] = ['P1', 'P2', 'P3', 'P4']
const TYPES = Object.keys(TYPE_LABEL) as TicketType[]

export type WidgetKind = 'number' | 'list' | 'breakdown'
/** A widget the user made: a count, a list or a breakdown of the tickets that match its filter. */
export interface CustomWidgetDef {
  id: string
  title: string
  kind: WidgetKind
  /** 'open', 'all' or one status. */
  status: string
  priority: '' | Priority
  type: '' | TicketType
  assignee: '' | 'me' | 'none'
  group: '' | 'mine'
  /** What a breakdown splits the tickets by. */
  by: 'status' | 'priority' | 'type'
}

const KIND_LABEL: Record<WidgetKind, string> = { number: 'Number', list: 'Ticket list', breakdown: 'Breakdown' }

/** The ticket-list query a widget stands for, as API (and ticket-list link) parameters. */
function query(def: CustomWidgetDef, dates: Record<string, string>): Record<string, string> {
  const q: Record<string, string> = { ...dates }
  q.status = def.status === 'open' ? OPEN_STATUSES.join(',') : def.status === 'all' ? '' : def.status
  if (def.priority) q.priority = def.priority
  if (def.type) q.type = def.type
  if (def.assignee) q.assignee = def.assignee
  if (def.group) q.group = def.group
  return q
}
const link = (q: Record<string, string>) => `/tickets?${new URLSearchParams(q)}`
const total = (q: Record<string, string>) => api<Page<TicketListItem>>(`/tickets?${new URLSearchParams({ ...q, pageSize: '1' })}`).then((p) => p.total)

/** One line describing the filter, shown under the widget's title. */
function describe(def: CustomWidgetDef) {
  const parts = [def.status === 'open' ? 'Open' : def.status === 'all' ? 'All' : STATUS_LABEL[def.status as TicketStatus]]
  if (def.priority) parts.push(PRIORITY_LABEL[def.priority])
  if (def.type) parts.push(TYPE_LABEL[def.type].toLowerCase() + 's')
  else parts.push('tickets')
  if (def.assignee === 'me') parts.push('assigned to me')
  if (def.assignee === 'none') parts.push('unassigned')
  if (def.group === 'mine') parts.push('in my groups')
  return parts.join(' ')
}

type Loaded =
  | { kind: 'number'; value: number }
  | { kind: 'list'; items: TicketListItem[]; total: number }
  | { kind: 'breakdown'; rows: { key: string; label: string; value: number; to: string }[] }

export function CustomWidgetView({ def, dates }: { def: CustomWidgetDef; dates: Record<string, string> }) {
  const q = query(def, dates)
  const key = JSON.stringify([def, q])
  const [state, setState] = useState<{ key: string; data: Loaded | null; error: boolean }>({ key: '', data: null, error: false })

  useEffect(() => {
    let cancelled = false
    const [d, qq] = JSON.parse(key) as [CustomWidgetDef, Record<string, string>]
    const load = async (): Promise<Loaded> => {
      if (d.kind === 'number') return { kind: 'number', value: await total(qq) }
      if (d.kind === 'list') {
        const page = await api<Page<TicketListItem>>(`/tickets?${new URLSearchParams({ ...qq, pageSize: '8' })}`)
        return { kind: 'list', items: page.items, total: page.total }
      }
      // A breakdown only splits by what the filter leaves open.
      const keys: { key: string; label: string; set: Record<string, string> }[] =
        d.by === 'priority'
          ? PRIORITIES.map((p) => ({ key: p, label: PRIORITY_LABEL[p], set: { priority: p } }))
          : d.by === 'type'
            ? TYPES.map((t) => ({ key: t, label: TYPE_LABEL[t], set: { type: t } }))
            : (d.status === 'open' ? OPEN_STATUSES : d.status === 'all' ? ALL_STATUSES : [d.status as TicketStatus]).map((s) => ({
                key: s,
                label: STATUS_LABEL[s],
                set: { status: s },
              }))
      const values = await Promise.all(keys.map((k) => total({ ...qq, ...k.set })))
      return { kind: 'breakdown', rows: keys.map((k, i) => ({ key: k.key, label: k.label, value: values[i], to: link({ ...qq, ...k.set }) })) }
    }
    load()
      .then((data) => !cancelled && setState({ key, data, error: false }))
      .catch(() => !cancelled && setState({ key, data: null, error: true }))
    return () => {
      cancelled = true
    }
  }, [key])

  const data = state.key === key ? state.data : null
  const error = state.key === key && state.error

  if (def.kind === 'number')
    return (
      <Link to={link(q)} className="stat">
        <span className="stat-label">{def.title}</span>
        <span className="stat-value">{data?.kind === 'number' ? data.value : error ? 'None' : '…'}</span>
        <span className="stat-note">{describe(def)}</span>
      </Link>
    )

  return (
    <article className="panel">
      <div className="panel-head">
        <h2>{def.title}</h2>
        <Link to={link(q)}>See all</Link>
      </div>
      {error && <ErrorLine>Could not load this widget</ErrorLine>}
      {!data && !error && <Loading />}
      {data?.kind === 'list' &&
        (data.items.length ? (
          <ul className="recent">
            {data.items.map((t) => (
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
          <p className="muted">No tickets match</p>
        ))}
      {data?.kind === 'breakdown' && (
        <ul className="bar-list">
          {data.rows.map((r) => {
            const max = Math.max(1, ...data.rows.map((x) => x.value))
            return (
              <li key={r.key}>
                <Link to={r.to} className="bar-row">
                  <span className="bar-label">{r.label}</span>
                  <span className="bar-value">{r.value}</span>
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${(r.value / max) * 100}%` }} />
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <p className="muted custom-note">{describe(def)}</p>
    </article>
  )
}

const blank = (): CustomWidgetDef => ({
  id: '',
  title: '',
  kind: 'number',
  status: 'open',
  priority: '',
  type: '',
  assignee: '',
  group: '',
  by: 'priority',
})

/** The form for making (or changing) a widget, in a dialog. */
export function WidgetBuilder({ initial, onSave, onClose }: { initial?: CustomWidgetDef; onSave: (def: CustomWidgetDef) => void; onClose: () => void }) {
  const [def, setDef] = useState<CustomWidgetDef>(initial ?? blank())
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  const set = <K extends keyof CustomWidgetDef>(k: K, v: CustomWidgetDef[K]) => setDef((d) => ({ ...d, [k]: v }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSave({ ...def, title: def.title.trim() || describe(def), id: def.id || `custom:${Math.random().toString(36).slice(2, 10)}` })
  }

  return (
    <dialog ref={dialog} className="builder" onClose={onClose} aria-labelledby="builder-title">
      <form onSubmit={submit}>
        <h2 id="builder-title">{initial ? 'Edit widget' : 'Create a widget'}</h2>

        <fieldset className="builder-kinds">
          <legend>Show</legend>
          {(Object.keys(KIND_LABEL) as WidgetKind[]).map((k) => (
            <label key={k} className={def.kind === k ? 'kind active' : 'kind'}>
              <input type="radio" name="kind" checked={def.kind === k} onChange={() => set('kind', k)} />
              {KIND_LABEL[k]}
            </label>
          ))}
        </fieldset>

        <label>
          Title
          <input value={def.title} placeholder={describe(def)} onChange={(e) => set('title', e.target.value)} />
        </label>

        <div className="builder-grid">
          <label>
            Status
            <select value={def.status} onChange={(e) => set('status', e.target.value)}>
              <option value="open">Open (any open status)</option>
              <option value="all">Any status</option>
              {ALL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select value={def.priority} onChange={(e) => set('priority', e.target.value as CustomWidgetDef['priority'])}>
              <option value="">Any priority</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p} {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Type
            <select value={def.type} onChange={(e) => set('type', e.target.value as CustomWidgetDef['type'])}>
              <option value="">Any type</option>
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Assignee
            <select value={def.assignee} onChange={(e) => set('assignee', e.target.value as CustomWidgetDef['assignee'])}>
              <option value="">Anyone</option>
              <option value="me">Me</option>
              <option value="none">Unassigned</option>
            </select>
          </label>
          <label>
            Group
            <select value={def.group} onChange={(e) => set('group', e.target.value as CustomWidgetDef['group'])}>
              <option value="">Any group</option>
              <option value="mine">My groups</option>
            </select>
          </label>
          {def.kind === 'breakdown' && (
            <label>
              Split by
              <select value={def.by} onChange={(e) => set('by', e.target.value as CustomWidgetDef['by'])}>
                <option value="priority">Priority</option>
                <option value="status">Status</option>
                <option value="type">Type</option>
              </select>
            </label>
          )}
        </div>

        <p className="muted builder-note">The dashboard’s date range applies to every widget.</p>

        <div className="builder-actions">
          <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit">{initial ? 'Save widget' : 'Add widget'}</button>
        </div>
      </form>
    </dialog>
  )
}
