import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Columns3 } from 'lucide-react'
import { api, ApiError, type User } from './api'

/** One column a list can show. The list decides what each shows; a list editor decides which show. */
export interface Column<T> {
  key: string
  label: string
  render: (row: T) => ReactNode
  /** Shown until a list editor chooses otherwise. Default true. */
  default?: boolean
  className?: string
}

type Layouts = Record<string, string[]>

const LayoutsContext = createContext<{
  layouts: Layouts
  save: (list: string, columns: string[]) => Promise<void>
  reset: (list: string) => Promise<void>
} | null>(null)

/** Loads the column choices for every list once, for the whole app. */
export function ListLayoutsProvider({ children }: { children: ReactNode }) {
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
  const value = useMemo(() => ({ layouts, save, reset }), [layouts, save, reset])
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
  me,
  rowClassName,
  caption,
}: {
  /** Names the layout: one per list, e.g. 'incidents'. */
  list: string
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  me: User
  rowClassName?: (row: T) => string | undefined
  caption?: string
}) {
  const context = useContext(LayoutsContext)
  const chosen = context?.layouts[list]
  const shown = useMemo(() => {
    const byKey = new Map(columns.map((c) => [c.key, c]))
    // A name the app no longer has is skipped; if nothing is left, the defaults show.
    const picked = chosen?.map((k) => byKey.get(k)).filter((c): c is Column<T> => !!c) ?? []
    return picked.length ? picked : columns.filter((c) => c.default !== false)
  }, [columns, chosen])
  const editor = me.roles.includes('list_editor')

  return (
    <div className="list-table">
      {editor && context && (
        <ColumnPicker
          list={list}
          columns={columns}
          shown={shown.map((c) => c.key)}
          customised={!!chosen}
          onSave={(keys) => context.save(list, keys)}
          onReset={() => context.reset(list)}
        />
      )}
      <div className="table-scroll">
        <table className="tickets">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr>
              {shown.map((c) => (
                <th key={c.key} scope="col">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} className={rowClassName?.(row)}>
                {shown.map((c) => (
                  <td key={c.key} className={c.className}>
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
          {error && <p className="error">{error}</p>}
          <div className="builder-actions">
            {customised && (
              <button type="button" className="link" disabled={busy} onClick={() => void run(onReset)}>
                Back to the default columns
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
