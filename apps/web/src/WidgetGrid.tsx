import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { GripHorizontal } from 'lucide-react'

export interface Widget {
  id: string
  /** Names the widget for its drag and resize controls. */
  title: string
  /** Width in sixtieths of the grid: 60 is full width, 30 half, 20 a third, 15 a quarter, 12 a fifth. */
  defaultW: number
  minW?: number
  content: ReactNode
}

interface Layout {
  order: string[]
  size: Record<string, { w: number; h: number | null }>
}

const COLS = 60
const STEP = 5 // resizing snaps to twelfths of the width
const ROW = 4 // px: the grid's row unit; widgets span as many rows as their height needs
const GAP = 16
const MIN_H = 96

function loadLayout(key: string): Layout | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as Layout) : null
  } catch {
    return null
  }
}

/**
 * A packed grid of 60 columns (so 2 to 6 equal widgets always fill a row). Each widget spans the rows its content needs, so a short widget
 * never leaves a hole beside a tall one. Widgets reorder by dragging the grip and resize from
 * the corner; both also work from the keyboard. The layout is saved under `storageKey`.
 */
export function WidgetGrid({ widgets, storageKey }: { widgets: Widget[]; storageKey: string }) {
  const [saved, setSaved] = useState<Layout | null>(() => loadLayout(storageKey))
  const [dragging, setDragging] = useState<string | null>(null)
  const [armed, setArmed] = useState<string | null>(null)
  const grid = useRef<HTMLDivElement>(null)

  // The saved layout, reconciled with the widgets this user has now: new ones go last, gone ones drop out.
  const ids = widgets.map((w) => w.id)
  const order = [...(saved?.order.filter((id) => ids.includes(id)) ?? []), ...ids.filter((id) => !saved?.order.includes(id))]
  const sizeOf = (w: Widget) => saved?.size[w.id] ?? { w: w.defaultW, h: null }
  const byId = new Map(widgets.map((w) => [w.id, w]))

  const save = useCallback(
    (next: Layout) => {
      setSaved(next)
      localStorage.setItem(storageKey, JSON.stringify(next))
    },
    [storageKey],
  )
  const current = (): Layout => ({ order, size: Object.fromEntries(widgets.map((w) => [w.id, sizeOf(w)])) })

  const move = (id: string, to: number) => {
    const next = order.filter((x) => x !== id)
    next.splice(Math.max(0, Math.min(to, next.length)), 0, id)
    save({ ...current(), order: next })
  }
  const resize = (id: string, size: { w: number; h: number | null }) => save({ ...current(), size: { ...current().size, [id]: size } })

  return (
    <>
      <div className="widget-grid" ref={grid}>
        {order.map((id, index) => {
          const w = byId.get(id)!
          const size = sizeOf(w)
          return (
            <WidgetBox
              key={id}
              widget={w}
              size={size}
              index={index}
              count={order.length}
              grid={grid}
              draggable={armed === id}
              dragging={dragging === id}
              onArm={(on) => setArmed(on ? id : null)}
              onDragStart={() => setDragging(id)}
              onDragEnd={() => {
                setDragging(null)
                setArmed(null)
              }}
              onDragOverMe={(after) => {
                if (!dragging || dragging === id) return
                const without = order.filter((x) => x !== dragging)
                const at = without.indexOf(id) + (after ? 1 : 0)
                if (order.indexOf(dragging) !== at) move(dragging, at)
              }}
              onMove={(to) => move(id, to)}
              onResize={(s) => resize(id, s)}
            />
          )
        })}
      </div>
      {saved && (
        <p className="widget-reset">
          <button
            className="link"
            onClick={() => {
              localStorage.removeItem(storageKey)
              setSaved(null)
            }}
          >
            Reset layout
          </button>
        </p>
      )}
    </>
  )
}

function WidgetBox(props: {
  widget: Widget
  size: { w: number; h: number | null }
  index: number
  count: number
  grid: RefObject<HTMLDivElement | null>
  draggable: boolean
  dragging: boolean
  onArm: (on: boolean) => void
  onDragStart: () => void
  onDragEnd: () => void
  onDragOverMe: (after: boolean) => void
  onMove: (to: number) => void
  onResize: (size: { w: number; h: number | null }) => void
}) {
  const { widget, size, index, count, grid } = props
  const box = useRef<HTMLDivElement>(null)
  const [rows, setRows] = useState(1)
  const [live, setLive] = useState<{ w: number; h: number | null } | null>(null)
  const shown = live ?? size
  const minW = widget.minW ?? 10

  // Span as many 4px rows as the content is tall, plus the gap below it.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setRows(Math.ceil((el.getBoundingClientRect().height + GAP) / ROW))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Corner handle: drag to set width (snapped to columns) and height.
  const startResize = (e: PointerEvent<HTMLButtonElement>) => {
    const el = box.current
    const g = grid.current
    if (!el || !g) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const col = (g.clientWidth + GAP) / COLS
    const start = { x: e.clientX, y: e.clientY, w: shown.w, h: el.getBoundingClientRect().height }
    let last = { w: shown.w, h: shown.h }
    const onMove = (ev: globalThis.PointerEvent) => {
      last = {
        w: Math.max(minW, Math.min(COLS, Math.round((start.w + (ev.clientX - start.x) / col) / STEP) * STEP)),
        h: Math.max(MIN_H, Math.round(start.h + ev.clientY - start.y)),
      }
      setLive(last)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setLive(null)
      props.onResize(last)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const resizeKeys = (e: KeyboardEvent) => {
    const h = shown.h ?? box.current?.getBoundingClientRect().height ?? MIN_H
    const steps: Record<string, { w: number; h: number | null }> = {
      ArrowLeft: { w: Math.max(minW, shown.w - STEP), h: shown.h },
      ArrowRight: { w: Math.min(COLS, shown.w + STEP), h: shown.h },
      ArrowUp: { w: shown.w, h: Math.max(MIN_H, h - 16) },
      ArrowDown: { w: shown.w, h: h + 16 },
    }
    if (steps[e.key]) {
      e.preventDefault()
      props.onResize(steps[e.key])
    }
  }

  const moveKeys = (e: KeyboardEvent) => {
    const to = { ArrowLeft: index - 1, ArrowUp: index - 1, ArrowRight: index + 1, ArrowDown: index + 1, Home: 0, End: count - 1 }[e.key]
    if (to !== undefined) {
      e.preventDefault()
      props.onMove(to)
      // Keep focus on this grip after React moves the element.
      const target = e.currentTarget as HTMLElement
      requestAnimationFrame(() => target.focus())
    }
  }

  const style: CSSProperties = { gridColumn: `span ${shown.w}`, gridRowEnd: `span ${rows}` }

  return (
    <div
      className={`widget${props.dragging ? ' dragging' : ''}${live ? ' resizing' : ''}`}
      style={style}
      draggable={props.draggable}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', widget.id)
        props.onDragStart()
      }}
      onDragEnd={props.onDragEnd}
      onDragOver={(e) => {
        e.preventDefault()
        const r = e.currentTarget.getBoundingClientRect()
        props.onDragOverMe(e.clientX > r.left + r.width / 2)
      }}
      onDrop={(e) => e.preventDefault()}
    >
      <div className="widget-box" ref={box} style={shown.h ? { height: shown.h } : undefined}>
        {widget.content}
      </div>
      <button
        className="widget-grip"
        aria-label={`Move ${widget.title}. Use arrow keys to move it earlier or later.`}
        title="Drag to move"
        onPointerDown={() => props.onArm(true)}
        onPointerUp={() => props.onArm(false)}
        onKeyDown={moveKeys}
      >
        <GripHorizontal size={16} strokeWidth={1.5} />
      </button>
      <button
        className="widget-resize"
        aria-label={`Resize ${widget.title}: ${Math.round((shown.w / COLS) * 100)}% wide. Arrow keys change width and height; double-click fits the height to the content.`}
        title="Drag to resize. Double-click to fit the content."
        onPointerDown={startResize}
        onKeyDown={resizeKeys}
        onDoubleClick={() => props.onResize({ w: shown.w, h: null })}
      />
    </div>
  )
}
