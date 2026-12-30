import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { api, type Page } from './api'
import type { FilterField } from './conditions'
import { ExportButton } from './ExportButton'
import { ListTable, type Column } from './ListTable'
import { RecordHeader, type RelatedLink } from './Record'
import { useOpenSysId } from './search'
import { ErrorLine, Loading } from './RecordParts'

/** One set of query values a tab or a queue stands for. An empty value means "don't filter". */
export interface ListView {
  label: string
  query: Record<string, string>
}

/**
 * A list of one kind of desk record, paged, sorted and filtered by the API: its views as tabs, its
 * queues, a search box, condition filters and an export of what it shows. The address holds it
 * all, so a list can be shared and gone back to.
 */
export function PagedList<T extends { id: string }>({
  path,
  list,
  exportTable,
  title,
  noun,
  about,
  views,
  queues,
  placeholder,
  columns,
  filterFields,
  actions,
  related,
  choices,
  empty,
}: {
  /** The API's list, e.g. /problems. */
  path: string
  /** The name its column layout is saved under. */
  list: string
  exportTable?: string
  title: string
  noun: [one: string, many: string]
  /** A sentence after the count: what these records are for. */
  about?: string
  /** The first one shows until another is picked. */
  views: ListView[]
  queues?: ListView[]
  placeholder: string
  columns: Column<T>[]
  filterFields: FilterField[]
  /** Buttons; given what the list shows, for the ones that act on it. */
  actions?: ReactNode | ((query: URLSearchParams) => ReactNode)
  related?: RelatedLink[]
  /** More ways to narrow the list, before the search box. `update` puts a choice in the address. */
  choices?: (params: URLSearchParams, update: (changes: Record<string, string>) => void) => ReactNode
  empty: string
}) {
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<Page<T> | null>(null)
  const [error, setError] = useState('')
  const openSysId = useOpenSysId()
  const page = Number(params.get('page') ?? 1)

  const defaults = views[0].query
  const query = new URLSearchParams(params)
  for (const [key, value] of Object.entries(defaults)) if (!query.has(key)) query.set(key, value)
  for (const [key, value] of [...query]) if (!value) query.delete(key)
  const search = query.toString()

  useEffect(() => {
    let cancelled = false
    api<Page<T>>(`${path}?${search}`)
      .then((d) => {
        if (cancelled) return
        setError('')
        setData(d)
      })
      .catch(() => !cancelled && setError(`Could not load ${noun[1]}.`))
    return () => {
      cancelled = true
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the noun never changes for a list
  }, [path, search])

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) next.set(k, v)
    if (!('page' in changes)) next.delete('page')
    setParams(next)
  }
  const showing = (view: ListView) => Object.entries(view.query).every(([k, v]) => (query.get(k) ?? '') === v)
  const sort = params.get('sort') ? { key: params.get('sort')!, dir: params.get('dir') === 'desc' ? ('desc' as const) : ('asc' as const) } : null
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <section>
      <RecordHeader
        title={title}
        meta={data ? `${data.total} ${data.total === 1 ? noun[0] : noun[1]} in this view.${about ? ` ${about}` : ''}` : undefined}
        actions={
          <>
            {exportTable && <ExportButton table={exportTable} query={query} />}
            {typeof actions === 'function' ? actions(query) : actions}
          </>
        }
        related={related}
      />
      {/^ACC/i.test(params.get('company') ?? '') && (
        <p className="filter-note">
          Showing one company’s {noun[1]}.{' '}
          <button type="button" className="link" onClick={() => update({ company: '' })}>
            Show every company’s
          </button>
        </p>
      )}
      <div className="filters">
        {views.length > 1 && (
          <div className="tabs" role="tablist">
            {views.map((v) => (
              <button key={v.label} role="tab" aria-selected={showing(v)} className={showing(v) ? 'tab active' : 'tab'} onClick={() => update(v.query)}>
                {v.label}
              </button>
            ))}
          </div>
        )}
        {queues && (
          <select aria-label="Queue" value={queues.findIndex(showing)} onChange={(e) => update(queues[Number(e.target.value)].query)}>
            {queues.every((q) => !showing(q)) && <option value={-1}>Filtered</option>}
            {queues.map((q, i) => (
              <option key={q.label} value={i}>
                {q.label}
              </option>
            ))}
          </select>
        )}
        {choices?.(params, update)}
        <input
          type="search"
          aria-label="Search"
          placeholder={placeholder}
          defaultValue={params.get('q') ?? ''}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            const value = e.currentTarget.value
            void openSysId(value).then((opened) => !opened && update({ q: value }))
          }}
        />
      </div>
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data && (
        <ListTable
          key={list}
          list={list}
          columns={columns}
          rows={data.items}
          rowKey={(r) => r.id}
          sort={sort}
          onSortChange={(next) => update({ sort: next.key, dir: next.dir })}
          filter={params.get('filter')}
          onFilterChange={(filter) => update({ filter })}
          filterFields={filterFields}
          empty={empty}
        />
      )}
      {data && pages > 1 && (
        <div className="pager">
          <button className="secondary" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
            Previous
          </button>
          <span>
            Page {page} of {pages}, {data.total} {noun[1]}
          </span>
          <button className="secondary" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })}>
            Next
          </button>
        </div>
      )}
    </section>
  )
}

/** The queues of a record a group works: everyone's, the person's groups', and their own. */
export const workQueues = (all: string): ListView[] => [
  { label: all, query: { group: '', assignee: '' } },
  { label: 'My groups', query: { group: 'mine', assignee: '' } },
  { label: 'My groups, unassigned', query: { group: 'mine', assignee: 'none' } },
  { label: 'Assigned to me', query: { group: '', assignee: 'me' } },
]
