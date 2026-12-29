import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Columns3, Copy, ListFilter, ListTree, X } from 'lucide-react'
import { api, ApiError, type User } from './api'
import { cellText, copyText, groupRows, nextSort, numberOf, sortRows, sysIdOf } from './listSort'
import { decodeConditions, encodeConditions, filterRows, type Condition, type FilterField } from './conditions'
import { FilterBuilder, FilterCrumbs } from './FilterBuilder'
import { ErrorLine } from './RecordParts'

/** One column a list can show. The list decides what each shows; a list editor decides which show. */
export interface Column<T> {
  key: string
  label: string
  render: (row: T) => ReactNode
  /** Shown until a list editor chooses otherwise. Default true. */
  default?: boolean
  className?: string
  /** The words the column shows, where `render` gives a component they can't be read from. */
  text?: (row: T) => string
  /** What the column sorts by on screen; without it, the text it shows. */
  sortValue?: (row: T) => string | number | null | undefined
  /** False: the column's name can't be clicked to sort. Default true. */
  sortable?: boolean
  /** A column of buttons: nothing to sort, filter or group by, and it can be moved but not hidden. */
  action?: boolean
}

/** A list's order: a column and a direction. */
export interface SortState {
  key: string
  dir: 'asc' | 'desc'
}

type Layouts = Record<string, string[]>

const LayoutsContext = createContext<{
  /** Whether the person signed in chooses columns for everyone. */
  editor: boolean
  layouts: Layouts
  save: (list: string, columns: string[]) => Promise<void>
  reset: (list: string) => Promise<void>
} | null>(null)

/** Loads the column choices for every list once, for the whole app. */
export function ListLayoutsProvider({ me, children }: { me: User; children: ReactNode }) {
  const editor = me.roles.includes('list_editor')
  const [layouts, setLayouts] = useState<Layouts>({})
  useEffect(() => {
    api<Layouts>('/list-layouts')
      .then(setLayouts)
      .catch(() => {})
  }, [])
  const save = useCallback(async (list: string, columns: string[]) => {
    await api(`/list-layouts/${list}`, { method: 'PUT', body: { columns } })
    setLayouts((l) => ({ ...l, [list]: columns }))
  }, [])
  const reset = useCallback(async (list: string) => {
    await api(`/list-layouts/${list}`, { method: 'DELETE' })
    setLayouts(({ [list]: _gone, ...rest }) => rest)
  }, [])
  const value = useMemo(() => ({ editor, layouts, save, reset }), [editor, layouts, save, reset])
  return <LayoutsContext.Provider value={value}>{children}</LayoutsContext.Provider>
}

/**
 * A list's table. Shows the columns a list editor chose for everyone, or the list's defaults;
 * people with the List editor role get a Columns button to change them.
 */
export function ListTable<T>({
  list,
  columns,
  rows,
  rowKey,
  rowClassName,
  caption,
  sort: serverSort,
  onSortChange,
  filter: serverFilter,
  onFilterChange,
  filterFields,
  empty,
  totals,
}: {
  /** Names the layout: one per list, e.g. 'incidents'. */
  list: string
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  rowClassName?: (row: T) => string | undefined
  caption?: string
  /**
   * Paged lists sort on the server: pass the order the page was loaded in, and take the next one
   * from onSortChange. Without them, the list sorts its rows on screen.
   */
  sort?: SortState | null
  onSortChange?: (sort: SortState) => void
  /**
   * Paged lists filter on the server too: pass the encoded query the page was loaded with, the
   * fields the API filters on, and take the next filter from onFilterChange. Without them, the
   * list filters its rows on screen by its columns.
   */
  filter?: string | null
  onFilterChange?: (filter: string) => void
  filterFields?: FilterField[]
  /** Shown under the columns when there are no rows and no filter. */
  empty?: ReactNode
  /** A last row under the columns named here. It adds up every row, so it hides while a filter is on. */
  totals?: Record<string, ReactNode>
}) {
  const context = useContext(LayoutsContext)
  const chosen = context?.layouts[list]
  const [localSort, setLocalSort] = useState<SortState | null>(null)
  const sort = onSortChange ? (serverSort ?? null) : localSort
  const [menu, setMenu] = useState<{ x: number; y: number; sysId?: string; number?: string; column?: Column<T> } | null>(null)
  // Grouping is each person's own choice for a list, kept in this browser.
  const groupStore = `list-group:${list}`
  const [groupBy, setGroupByState] = useState<string | null>(() => localStorage.getItem(groupStore))
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const setGroupBy = (key: string | null) => {
    setMenu(null)
    setCollapsed(new Set())
    setGroupByState(key)
    if (key) localStorage.setItem(groupStore, key)
    else localStorage.removeItem(groupStore)
  }
  const [copied, setCopied] = useState('')
  // Every record has a Sys ID: a column of its own, hidden until someone shows it.
  const withSysId = rows.length ? rows.some((r) => sysIdOf(r)) : !!chosen?.includes('sys_id')
  const allColumns = useMemo<Column<T>[]>(
    () =>
      withSysId && !columns.some((c) => c.key === 'sys_id')
        ? [...columns, { key: 'sys_id', label: 'Sys ID', default: false, className: 'sys-id', render: (r: T) => sysIdOf(r) ?? '' }]
        : columns,
    [columns, withSysId],
  )
  const shown = useMemo(() => {
    const byKey = new Map(allColumns.map((c) => [c.key, c]))
    // A name the app no longer has is skipped; if nothing is left, the defaults show.
    const picked = chosen?.map((k) => byKey.get(k)).filter((c): c is Column<T> => !!c) ?? []
    if (!picked.length) return allColumns.filter((c) => c.default !== false)
    // Buttons always show: whoever chose the columns may not have been offered them.
    return [...picked, ...allColumns.filter((c) => c.action && !picked.includes(c))]
  }, [allColumns, chosen])
  const editor = !!context?.editor

  // The condition filter. On screen, it's each person's own, kept for this browser tab.
  const filterStore = `list-filter:${list}`
  const [localFilter, setLocalFilter] = useState(() => sessionStorage.getItem(filterStore) ?? '')
  const [building, setBuilding] = useState(false)
  const fields = useMemo<FilterField[]>(
    () =>
      filterFields ??
      allColumns.filter((c) => !c.action).map((c) => ({
        key: c.key,
        label: c.label,
        kind: rows.length && typeof c.sortValue?.(rows[0]) === 'number' ? ('number' as const) : ('text' as const),
      })),
    [filterFields, allColumns, rows],
  )
  const conditions = useMemo(() => decodeConditions(onFilterChange ? serverFilter : localFilter, fields), [onFilterChange, serverFilter, localFilter, fields])
  const applyFilter = (next: Condition[]) => {
    setBuilding(false)
    const encoded = encodeConditions(next)
    if (onFilterChange) return onFilterChange(encoded)
    setLocalFilter(encoded)
    if (encoded) sessionStorage.setItem(filterStore, encoded)
    else sessionStorage.removeItem(filterStore)
  }
  const shownRows = useMemo(() => {
    if (onFilterChange) return rows
    return filterRows(rows, conditions, (row, key) => {
      const column = allColumns.find((c) => c.key === key)
      if (!column) return null
      const kind = fields.find((f) => f.key === key)?.kind
      return kind === 'number' && column.sortValue ? column.sortValue(row) : cellText(column, row)
    })
  }, [rows, conditions, allColumns, fields, onFilterChange])

  const ordered = useMemo(() => {
    if (onSortChange || !localSort) return shownRows
    const column = allColumns.find((c) => c.key === localSort.key)
    return column ? sortRows(shownRows, column, localSort.dir) : shownRows
  }, [shownRows, allColumns, localSort, onSortChange])
  const groupColumn = groupBy ? allColumns.find((c) => c.key === groupBy) : undefined
  const groups = useMemo(() => (groupColumn ? groupRows(ordered, groupColumn) : null), [ordered, groupColumn])
  const toggleGroup = (value: string) =>
    setCollapsed((s) => {
      const next = new Set(s)
      if (next.has(value)) next.delete(value)
      else next.add(value)
      return next
    })
  const clickSort = (key: string) => {
    const next = nextSort(sort, key)
    if (onSortChange) onSortChange(next)
    else setLocalSort(next)
  }

  // The row menu closes on a click elsewhere, Escape, scrolling or resizing.
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    const onDown = (e: MouseEvent) => !(e.target as Element).closest?.('.row-menu') && close()
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [menu])
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(''), 2000)
    return () => clearTimeout(t)
  }, [copied])

  const copy = async (text: string, what: string) => {
    setMenu(null)
    setCopied((await copyText(text)) ? `Copied ${what}: ${text}` : `Could not copy the ${what}`)
  }

  const openMenu = (e: { clientX: number; clientY: number }, what: { sysId?: string; number?: string; column?: Column<T> }) =>
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 220), y: Math.min(e.clientY, window.innerHeight - 120), ...what })

  const renderRow = (row: T) => (
    <tr
      key={rowKey(row)}
      className={rowClassName?.(row)}
      onContextMenu={(e) => {
        // Holding Shift keeps the browser's own menu, for links and text.
        if (e.shiftKey) return
        const sysId = sysIdOf(row)
        const number = numberOf(row)
        if (!sysId && !number) return
        e.preventDefault()
        openMenu(e, { sysId, number })
      }}
    >
      {shown.map((c) => (
        <td key={c.key} className={c.className}>
          {c.render(row)}
        </td>
      ))}
    </tr>
  )

  return (
    <div className="list-table">
      <div className="list-tools">
        {conditions.length > 0 && !building ? (
          <FilterCrumbs fields={fields} conditions={conditions} onChange={applyFilter} onEdit={() => setBuilding(true)} />
        ) : (
          <span />
        )}
        <span className="list-tools-end">
          {fields.length > 0 && (
            <button type="button" className="secondary small filter-btn" aria-expanded={building} onClick={() => setBuilding((b) => !b)}>
              <ListFilter size={16} strokeWidth={1.5} aria-hidden="true" />
              Filter
            </button>
          )}
          {editor && context && (
            <ColumnPicker
              list={list}
              columns={allColumns}
              shown={shown.map((c) => c.key)}
              customised={!!chosen}
              onSave={(keys) => context.save(list, keys)}
              onReset={() => context.reset(list)}
            />
          )}
        </span>
      </div>
      {building && <FilterBuilder fields={fields} conditions={conditions} onApply={applyFilter} onCancel={() => setBuilding(false)} />}
      {groups && (
        <p className="group-bar">
          <ListTree size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>
            Grouped by <strong>{groupColumn!.label}</strong>: {groups.length} {groups.length === 1 ? 'group' : 'groups'}
            {onSortChange ? ' on this page' : ''}
          </span>
          <button type="button" className="link" onClick={() => setGroupBy(null)}>
            Remove grouping
          </button>
        </p>
      )}
      <div className="table-scroll">
        <table className={shown.length > 4 ? 'tickets wide' : 'tickets'}>
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr>
              {shown.map((c) => {
                const on = sort?.key === c.key ? sort.dir : null
                return (
                  <th
                    key={c.key}
                    scope="col"
                    className={c.className}
                    aria-sort={on ? (on === 'asc' ? 'ascending' : 'descending') : undefined}
                    onContextMenu={(e) => {
                      // A column's name, right-clicked, offers to group the list by it.
                      if (e.shiftKey || c.action) return
                      e.preventDefault()
                      openMenu(e, { column: c })
                    }}
                  >
                    {c.sortable === false || c.action ? (
                      c.label
                    ) : (
                      <button type="button" className="sort-btn" onClick={() => clickSort(c.key)} title={`Sort by ${c.label}`}>
                        {c.label}
                        {on === 'asc' && <ArrowUp size={14} strokeWidth={1.75} aria-hidden="true" />}
                        {on === 'desc' && <ArrowDown size={14} strokeWidth={1.75} aria-hidden="true" />}
                      </button>
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {groups
              ? groups.map((g) => {
                  const shut = collapsed.has(g.value)
                  return (
                    <Fragment key={`g:${g.value}`}>
                      <tr className="group-row">
                        <th scope="rowgroup" colSpan={shown.length}>
                          <button type="button" className="group-toggle" aria-expanded={!shut} onClick={() => toggleGroup(g.value)}>
                            {shut ? <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" /> : <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />}
                            <span className="muted">{groupColumn!.label}:</span> {g.value || '(empty)'}
                            <span className="group-count">{g.rows.length}</span>
                          </button>
                        </th>
                      </tr>
                      {!shut && g.rows.map(renderRow)}
                    </Fragment>
                  )
                })
              : ordered.map(renderRow)}
            {ordered.length === 0 && (
              <tr className="empty-row">
                <td colSpan={shown.length}>
                  <div>{conditions.length ? 'No records match this filter' : (empty ?? 'No records yet')}</div>
                </td>
              </tr>
            )}
          </tbody>
          {totals && !conditions.length && ordered.length > 0 && (
            <tfoot>
              <tr>
                {shown.map((c) => (
                  <td key={c.key} className={c.className}>
                    {totals[c.key]}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {menu && (
        <div className="row-menu dash-menu" role="menu" style={{ top: menu.y, left: menu.x }} aria-label={menu.column ? `Column ${menu.column.label}` : 'Row'}>
          {menu.sysId && (
            <button type="button" role="menuitem" className="dash-menu-item" autoFocus onClick={() => void copy(menu.sysId!, 'Sys ID')}>
              <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
              Copy Sys ID
            </button>
          )}
          {menu.number && (
            <button type="button" role="menuitem" className="dash-menu-item" autoFocus={!menu.sysId} onClick={() => void copy(menu.number!, 'number')}>
              <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
              Copy number
            </button>
          )}
          {menu.column && menu.column.key !== groupBy && (
            <button type="button" role="menuitem" className="dash-menu-item" autoFocus={!menu.sysId && !menu.number} onClick={() => setGroupBy(menu.column!.key)}>
              <ListTree size={16} strokeWidth={1.5} aria-hidden="true" />
              Group by {menu.column.label}
            </button>
          )}
          {menu.column && groupBy && (
            <button type="button" role="menuitem" className="dash-menu-item" autoFocus={menu.column.key === groupBy} onClick={() => setGroupBy(null)}>
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
              Remove grouping
            </button>
          )}
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {copied}
      </p>
      {copied && <p className="copied-note" aria-hidden="true">{copied}</p>}
    </div>
  )
}

/** Choose and order a list's columns, for everyone. */
function ColumnPicker<T>({
  list,
  columns,
  shown,
  customised,
  onSave,
  onReset,
}: {
  list: string
  columns: Column<T>[]
  shown: string[]
  customised: boolean
  onSave: (keys: string[]) => Promise<void>
  onReset: () => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [order, setOrder] = useState<string[]>([])
  const [on, setOn] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const open = () => {
    // Shown columns first, in their order, then the rest as the list defines them.
    setOrder([...shown, ...columns.map((c) => c.key).filter((k) => !shown.includes(k))])
    setOn(new Set(shown))
    setError('')
    dialog.current?.showModal()
  }
  const label = (key: string) => columns.find((c) => c.key === key)?.label ?? key
  const move = (i: number, by: number) =>
    setOrder((o) => {
      const next = [...o]
      ;[next[i], next[i + by]] = [next[i + by], next[i]]
      return next
    })
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await action()
      dialog.current?.close()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the columns.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" className="secondary small columns-btn" onClick={open}>
        <Columns3 size={16} strokeWidth={1.5} aria-hidden="true" />
        Columns
      </button>
      <dialog ref={dialog} className="builder column-picker" aria-labelledby={`columns-${list}`}>
        <form
          method="dialog"
          onSubmit={(e) => {
            e.preventDefault()
            void run(() => onSave(order.filter((k) => on.has(k))))
          }}
        >
          <h2 id={`columns-${list}`}>Columns</h2>
          <p className="muted small">Everyone sees the columns you choose, in this order.</p>
          <ol className="column-list">
            {order.map((key, i) => (
              <li key={key}>
                <label>
                  <input
                    type="checkbox"
                    checked={on.has(key)}
                    disabled={!!columns.find((c) => c.key === key)?.action}
                    onChange={(e) =>
                      setOn((s) => {
                        const next = new Set(s)
                        if (e.target.checked) next.add(key)
                        else next.delete(key)
                        return next
                      })
                    }
                  />
                  {label(key)}
                </label>
                <span className="column-move">
                  <button type="button" className="icon" aria-label={`Move ${label(key)} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                  <button type="button" className="icon" aria-label={`Move ${label(key)} down`} disabled={i === order.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDown size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </span>
              </li>
            ))}
          </ol>
          <ErrorLine>{error}</ErrorLine>
          <div className="builder-actions">
            {customised && (
              <button type="button" className="link" disabled={busy} onClick={() => void run(onReset)}>
                Use the defaults
              </button>
            )}
            <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button type="submit" disabled={busy || on.size === 0}>
              Save for everyone
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}
