import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api, can, type Page, type SubtaskListItem, type User } from '../api'
import { subtaskFilterFields } from '../filterFields'
import { useOpenSysId } from '../search'
import { ListTable } from '../ListTable'
import { RecordHeader } from '../Record'
import { ExportButton } from '../ExportButton'
import { useFields } from '../fields'
import { subtaskColumns } from '../subtasks'

const VIEWS = [
  { label: 'Open', state: 'open' },
  { label: 'Closed', state: 'closed' },
  { label: 'All', state: '' },
]
const QUEUES = [
  { label: 'All subtasks', group: '', assignee: '' },
  { label: 'My groups', group: 'mine', assignee: '' },
  { label: 'My groups, unassigned', group: 'mine', assignee: 'none' },
  { label: 'Assigned to me', group: '', assignee: 'me' },
]

/** Every subtask, across incidents and requests: each group's share of the work. */
export default function SubtasksList({ me }: { me: User }) {
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<Page<SubtaskListItem> | null>(null)
  const [error, setError] = useState('')
  const { info } = useFields('subtasks')
  const state = params.get('state') ?? 'open'
  const page = Number(params.get('page') ?? 1)

  useEffect(() => {
    const query = new URLSearchParams(params)
    if (!query.has('state')) query.set('state', 'open')
    for (const [key, value] of [...query]) if (!value) query.delete(key)
    let cancelled = false
    api<Page<SubtaskListItem>>(`/subtasks?${query}`)
      .then((d) => !cancelled && setData(d))
      .catch(() => !cancelled && setError('Could not load subtasks.'))
    return () => {
      cancelled = true
    }
  }, [params])

  const openSysId = useOpenSysId()
  const sort = params.get('sort') ? { key: params.get('sort')!, dir: params.get('dir') === 'desc' ? ('desc' as const) : ('asc' as const) } : null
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
        title="Subtasks"
        meta={
          data
            ? `${data.total} ${data.total === 1 ? 'subtask' : 'subtasks'} in this view. Add one from an incident or request: its parent can’t be resolved until it’s done.`
            : undefined
        }
        actions={<ExportButton table="subtasks" query={new URLSearchParams({ state: 'open', ...Object.fromEntries(params) })} />}
        related={[
          ...(can(me, 'incidents', 'read') ? [{ to: '/incidents', label: 'Incidents' }] : []),
          ...(can(me, 'requests', 'read') ? [{ to: '/requests', label: 'Service requests' }] : []),
          ...(can(me, 'groups', 'read') ? [{ to: '/groups', label: 'Groups' }] : []),
        ]}
      />
      <div className="filters">
        <div className="tabs" role="tablist">
          {VIEWS.map((v) => (
            <button key={v.label} role="tab" aria-selected={state === v.state} className={state === v.state ? 'tab active' : 'tab'} onClick={() => update({ state: v.state })}>
              {v.label}
            </button>
          ))}
        </div>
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
        <input
          type="search"
          aria-label="Search"
          placeholder="Search number, title, parent or Sys ID"
          defaultValue={params.get('q') ?? ''}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            const value = e.currentTarget.value
            void openSysId(value).then((opened) => !opened && update({ q: value }))
          }}
        />
      </div>

      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <ListTable
          list="subtasks"
          columns={subtaskColumns(info)}
          rows={data.items}
          rowKey={(s) => s.id}
          me={me}
          sort={sort}
          onSortChange={(next) => update({ sort: next.key, dir: next.dir })}
          filter={params.get('filter')}
          onFilterChange={(filter) => update({ filter })}
          filterFields={subtaskFilterFields(info)}
          empty="No subtasks in this view"
        />
      )}
      {data && pages > 1 && (
        <div className="pager">
          <button className="secondary" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
            Previous
          </button>
          <span>
            Page {page} of {pages}, {data.total} subtasks
          </span>
          <button className="secondary" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })}>
            Next
          </button>
        </div>
      )}
    </section>
  )
}

