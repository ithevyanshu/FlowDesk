import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Plus, SquarePlus, Trash2 } from 'lucide-react'
import { newId, type Dashboards } from './dashboards'

const ICON = { size: 16, strokeWidth: 1.5 } as const

/** A button that opens a small menu; closes on outside click, Escape, or after a choice. */
function Menu({ label, className, children }: { label: ReactNode; className?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div className="dash-menu-box" ref={box}>
      <button className={className} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <div className="dash-menu" role="menu">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

/**
 * The dashboard's title, which is also a menu for switching between dashboards and making a new one.
 * In edit mode the title becomes a name field, with Add widget, Delete and Done beside it.
 */
export function DashboardPicker({
  dashboards,
  onChange,
  editing,
  setEditing,
  available,
  onAdd,
  customIds,
  onCreate,
  onDeleteWidget,
}: {
  dashboards: Dashboards
  onChange: (next: Dashboards) => void
  editing: boolean
  setEditing: (on: boolean) => void
  /** Widgets that are not on this dashboard yet. */
  available: { id: string; title: string }[]
  onAdd: (id: string) => void
  /** Widgets the user made, which can also be deleted from the menu. */
  customIds: string[]
  onCreate: () => void
  onDeleteWidget: (id: string) => void
}) {
  const board = dashboards.list.find((d) => d.id === dashboards.active) ?? dashboards.list[0]
  const rename = (name: string) => onChange({ ...dashboards, list: dashboards.list.map((d) => (d.id === board.id ? { ...d, name } : d)) })

  if (editing)
    return (
      <div className="dash-edit">
        <input className="dash-name" aria-label="Dashboard name" value={board.name} onChange={(e) => rename(e.target.value)} />
        <Menu
          className="secondary"
          label={
            <>
              <Plus {...ICON} />
              Add widget
            </>
          }
        >
          {(close) => (
            <>
              {available.map((w) => (
                <div key={w.id} className="dash-menu-row">
                  <button
                    role="menuitem"
                    className="dash-menu-item"
                    onClick={() => {
                      onAdd(w.id)
                      close()
                    }}
                  >
                    {w.title}
                  </button>
                  {customIds.includes(w.id) && (
                    <button
                      className="dash-menu-del"
                      aria-label={`Delete the widget ${w.title}`}
                      title="Delete this widget"
                      onClick={() => confirm(`Delete the widget "${w.title}"? It is removed from every dashboard.`) && onDeleteWidget(w.id)}
                    >
                      <Trash2 size={14} strokeWidth={1.5} />
                    </button>
                  )}
                </div>
              ))}
              {!available.length && <p className="dash-menu-empty">Every widget is on this dashboard</p>}
              <hr />
              <button
                role="menuitem"
                className="dash-menu-item"
                onClick={() => {
                  onCreate()
                  close()
                }}
              >
                <SquarePlus {...ICON} />
                Create widget
              </button>
            </>
          )}
        </Menu>
        {dashboards.list.length > 1 && (
          <button
            className="secondary"
            onClick={() => {
              if (!confirm(`Delete the dashboard "${board.name}"? Its widgets and layout are removed.`)) return
              const list = dashboards.list.filter((d) => d.id !== board.id)
              onChange({ active: list[0].id, list })
              setEditing(false)
            }}
          >
            <Trash2 {...ICON} />
            Delete
          </button>
        )}
        <button
          onClick={() => {
            if (!board.name.trim()) rename('Untitled dashboard')
            setEditing(false)
          }}
        >
          Done
        </button>
      </div>
    )

  return (
    <Menu
      className="dash-title"
      label={
        <>
          <h1>{board.name}</h1>
          <ChevronDown size={18} strokeWidth={1.5} />
        </>
      }
    >
      {(close) => (
        <>
          {dashboards.list.map((d) => (
            <button
              key={d.id}
              role="menuitemradio"
              aria-checked={d.id === board.id}
              className="dash-menu-item"
              onClick={() => {
                onChange({ ...dashboards, active: d.id })
                close()
              }}
            >
              <span className="dash-check">{d.id === board.id && <Check {...ICON} />}</span>
              {d.name}
            </button>
          ))}
          <hr />
          <button
            role="menuitem"
            className="dash-menu-item"
            onClick={() => {
              const id = newId()
              onChange({ active: id, list: [...dashboards.list, { id, name: 'New dashboard', widgets: [] }] })
              setEditing(true)
              close()
            }}
          >
            <span className="dash-check">
              <Plus {...ICON} />
            </span>
            New dashboard
          </button>
        </>
      )}
    </Menu>
  )
}
