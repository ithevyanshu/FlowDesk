import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

export interface Widget {
  id: string
  /** Names the widget for its move and resize controls. */
  title: string
  /** Width in sixtieths of the grid: 60 is full width, 30 half, 20 a third, 15 a quarter, 12 a fifth. */
  defaultW: number
  minW?: number
  content: ReactNode
}

type Size = { w: number; h: number | null }
interface Layout {
  order: string[]
  size: Record<string, Size>
}
interface Placed {
  id: string
  x: number
  y: number // px from the top of the grid
  w: number
  h: number // px, the widget's own height (without the gap below it)
}

const COLS = 60
const STEP = 5 // free resizing snaps to twelfths of the width
const ROW = 4 // px: the grid's row unit
const GAP = 16
const MIN_H = 96
const SNAP_PX = 20 // a resize this close to a neighbour's height or edge snaps to it
const SNAP_COLS = 3

function loadLayout(key: string): Layout | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as Layout) : null
  } catch {
    return null
  }
}

/**
 * Lays widgets out in reading order. Each one takes the highest free spot that is not above the
 * widget before it, so a short widget never leaves a hole beside a tall one, yet moving a widget
 * later in the order really moves it down the page.
 */
function place(order: string[], sizes: Map<string, { w: number; h: number }>): Placed[] {
  const skyline = new Array<number>(COLS).fill(0) // the first free px in each column
  const placed: Placed[] = []
  let floor = 0
  for (const id of order) {
    const { w, h } = sizes.get(id)!
    // Candidate left edges: the grid's start and the right edge of every placed widget.
    const xs = new Set([0, ...placed.map((p) => p.x + p.w)].filter((x) => x + w <= COLS))
    let best = { x: 0, y: Infinity }
    for (const x of xs) {
      const y = Math.max(floor, ...skyline.slice(x, x + w))
      if (y < best.y || (y === best.y && x < best.x)) best = { x, y }
    }
    placed.push({ id, x: best.x, y: best.y, w, h })
    for (let c = best.x; c < best.x + w; c++) skyline[c] = best.y + h + GAP
    floor = best.y
  }
  return placed
}

/**
 * A grid of widgets the user can rearrange. Drag the grip at the top of a widget to move it
 * anywhere, up, down or sideways, and drag its corner to resize; near a neighbour's size or edge
 * the resize snaps to match. Both work from the keyboard too. The layout is saved under `storageKey`.
 */
/**
 * Lays out the widgets. The layout can only be changed in edit mode, where each widget also gets
 * a remove button (when `onRemove` is given) and, where `onEdit` returns a handler, an edit button.
 */
export function WidgetGrid({
  widgets,
  storageKey,
  editing = false,
  onRemove,
  onEdit,
}: {
  widgets: Widget[]
  storageKey: string
  editing?: boolean
  onRemove?: (id: string) => void
  /** The handler that edits this widget, if it can be edited. */
  onEdit?: (id: string) => (() => void) | undefined
}) {
  const [saved, setSaved] = useState<Layout | null>(() => loadLayout(storageKey))
  const [measured, setMeasured] = useState<Record<string, number>>({})
  const [drag, setDrag] = useState<{ id: string; order: string[] } | null>(null)
  const [resizing, setResizing] = useState<{ id: string; size: { w: number; h: number }; hint: string | null } | null>(null)
  const grid = useRef<HTMLDivElement>(null)

  const ids = widgets.map((w) => w.id)
  const byId = new Map(widgets.map((w) => [w.id, w]))
  const savedOrder = [...(saved?.order.filter((id) => ids.includes(id)) ?? []), ...ids.filter((id) => !saved?.order.includes(id))]
  const order = drag?.order ?? savedOrder
  const sizeOf = (id: string): Size => saved?.size[id] ?? { w: byId.get(id)!.defaultW, h: null }

  // A widget's chosen height is a minimum: it always grows to fit its content, so it never scrolls
  // or clips. Its real height is measured, and that is what the layout uses.
  const effective = (id: string) => {
    const s = sizeOf(id)
    const w = resizing?.id === id ? resizing.size.w : s.w
    return { w, h: measured[id] ?? s.h ?? 120 }
  }
  const layout = place(order, new Map(order.map((id) => [id, effective(id)])))
  const at = new Map(layout.map((p) => [p.id, p]))

  const save = (next: Layout) => {
    setSaved(next)
    localStorage.setItem(storageKey, JSON.stringify(next))
  }
  const snapshot = (nextOrder = savedOrder): Layout => ({ order: nextOrder, size: Object.fromEntries(ids.map((id) => [id, sizeOf(id)])) })
  const colWidth = () => ((grid.current?.clientWidth ?? 0) + GAP) / COLS
  const onHeight = useCallback((id: string, px: number) => setMeasured((m) => (m[id] === px ? m : { ...m, [id]: px })), [])

  /** Where a widget goes if dropped at this point: before or after the widget under (or nearest) the pointer. */
  const orderFor = (id: string, px: number, py: number, current: string[]) => {
    const others = layout.filter((p) => p.id !== id)
    if (!others.length) return current
    const col = colWidth()
    const rect = (p: Placed) => ({ left: p.x * col, right: (p.x + p.w) * col - GAP, top: p.y, bottom: p.y + p.h })
    const dist = (p: Placed) => {
      const r = rect(p)
      return Math.hypot(Math.max(r.left - px, 0, px - r.right), Math.max(r.top - py, 0, py - r.bottom))
    }
    const target = others.reduce((a, b) => (dist(b) < dist(a) ? b : a))
    const r = rect(target)
    const fy = (py - r.top) / (r.bottom - r.top)
    // The top and bottom quarters decide by height; the middle band decides by side.
    const before = fy < 0.25 ? true : fy > 0.75 ? false : px < (r.left + r.right) / 2
    const next = current.filter((x) => x !== id)
    next.splice(next.indexOf(target.id) + (before ? 0 : 1), 0, id)
    return next
  }

  const startMove = (id: string, e: PointerEvent<HTMLButtonElement>) => {
    if (!grid.current || e.button !== 0) return
    e.preventDefault()
    let current = savedOrder
    setDrag({ id, order: current })
    const onMove = (ev: globalThis.PointerEvent) => {
      const g = grid.current!.getBoundingClientRect()
      const next = orderFor(id, ev.clientX - g.left, ev.clientY - g.top, current)
      if (next.join() !== current.join()) {
        current = next
        setDrag({ id, order: next })
      }
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setDrag(null)
      save(snapshot(current))
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  /** Snap a raw size to a neighbour's width, height or edges when close; otherwise to twelfths and 8px steps. */
  const snap = (id: string, raw: { w: number; h: number }, minW: number) => {
    const me = at.get(id)!
    const others = layout.filter((p) => p.id !== id)
    const name = (pid: string) => byId.get(pid)!.title
    let w = Math.max(minW, Math.min(COLS - me.x, Math.round(raw.w / STEP) * STEP))
    let h = Math.max(MIN_H, Math.round(raw.h / 8) * 8)
    const hints: string[] = []

    const nearest = <T extends { v: number }>(cands: T[], target: number) => cands.sort((a, b) => Math.abs(a.v - target) - Math.abs(b.v - target))[0]
    const bestW = nearest(
      others
        .flatMap((p) => [
          { v: p.w, why: `the width of ${name(p.id)}` },
          { v: p.x + p.w - me.x, why: `the right edge of ${name(p.id)}` },
        ])
        .filter((c) => c.v >= minW && me.x + c.v <= COLS),
      raw.w,
    )
    if (bestW && Math.abs(bestW.v - raw.w) <= SNAP_COLS) {
      w = bestW.v
      hints.push(bestW.why)
    }
    const bestH = nearest(
      others
        .flatMap((p) => [
          { v: p.h, why: `the height of ${name(p.id)}` },
          { v: p.y + p.h - me.y, why: `the bottom of ${name(p.id)}` },
        ])
        .filter((c) => c.v >= MIN_H),
      raw.h,
    )
    if (bestH && Math.abs(bestH.v - raw.h) <= SNAP_PX) {
      h = bestH.v
      hints.push(bestH.why)
    }
    return { size: { w, h }, hint: hints.length ? `Matches ${hints.join(' and ')}` : null }
  }

  const startResize = (id: string, e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const minW = byId.get(id)!.minW ?? 10
    const start = { x: e.clientX, y: e.clientY, w: effective(id).w, h: sizeOf(id).h ?? effective(id).h }
    const col = colWidth()
    let last: { size: { w: number; h: number }; hint: string | null } = { size: { w: start.w, h: start.h }, hint: null }
    setResizing({ id, ...last })
    const onMove = (ev: globalThis.PointerEvent) => {
      last = snap(id, { w: start.w + (ev.clientX - start.x) / col, h: start.h + ev.clientY - start.y }, minW)
      setResizing({ id, ...last })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setResizing(null)
      const s = snapshot()
      save({ ...s, size: { ...s.size, [id]: last.size } })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const moveKeys = (id: string, e: KeyboardEvent<HTMLButtonElement>) => {
    const i = savedOrder.indexOf(id)
    const to = { ArrowLeft: i - 1, ArrowUp: i - 1, ArrowRight: i + 1, ArrowDown: i + 1, Home: 0, End: savedOrder.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    const next = savedOrder.filter((x) => x !== id)
    next.splice(Math.max(0, Math.min(to, next.length)), 0, id)
    save(snapshot(next))
    const target = e.currentTarget
    requestAnimationFrame(() => target.focus())
  }

  const resizeKeys = (id: string, e: KeyboardEvent<HTMLButtonElement>) => {
    const w = effective(id).w
    const h = sizeOf(id).h ?? effective(id).h
    const minW = byId.get(id)!.minW ?? 10
    const next = {
      ArrowLeft: { w: Math.max(minW, w - STEP), h },
      ArrowRight: { w: Math.min(COLS, w + STEP), h },
      ArrowUp: { w, h: Math.max(MIN_H, h - 16) },
      ArrowDown: { w, h: h + 16 },
    }[e.key]
    if (!next) return
    e.preventDefault()
    const s = snapshot()
    save({ ...s, size: { ...s.size, [id]: next } })
  }

  const fitHeight = (id: string) => {
    const s = snapshot()
    save({ ...s, size: { ...s.size, [id]: { w: sizeOf(id).w, h: null } } })
  }

  return (
    <>
      <div className={`widget-grid${editing ? ' editing' : ''}${drag ? ' is-dragging' : ''}${resizing ? ' is-resizing' : ''}`} ref={grid}>
        {/* Rendered in a fixed order so React keeps each widget's element while its place changes. */}
        {ids.map((id) => {
          const p = at.get(id)!
          const w = byId.get(id)!
          const own = sizeOf(id)
          const isResizing = resizing?.id === id
          const style: CSSProperties = {
            gridColumn: `${p.x + 1} / span ${p.w}`,
            gridRow: `${Math.round(p.y / ROW) + 1} / span ${Math.ceil((p.h + GAP) / ROW)}`,
            order: order.indexOf(id),
          }
          return (
            <div key={id} className={`widget${drag?.id === id ? ' dragging' : ''}${isResizing ? ' resizing' : ''}`} style={style}>
              <Measure
                id={id}
                minHeight={isResizing ? resizing.size.h : own.h}
                onHeight={onHeight}
                corner={
                  editing && (
              <button
                className="widget-resize"
                aria-label={`Resize ${w.title}: ${Math.round((p.w / COLS) * 100)}% wide. Arrow keys change width and height; double-click fits the height to the content.`}
                title="Drag to resize. Double-click to fit the content."
                onPointerDown={(e) => startResize(id, e)}
                onKeyDown={(e) => resizeKeys(id, e)}
                onDoubleClick={() => fitHeight(id)}
              >
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                  <path d="M9 1 1 9M9 5 5 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none" />
                </svg>
              </button>
                  )
                }
              >
                {w.content}
              </Measure>
              {editing && (
                <>
              <button
                className="widget-grip"
                aria-label={`Move ${w.title}. Arrow keys move it earlier or later on the page.`}
                title="Drag to move"
                onPointerDown={(e) => startMove(id, e)}
                onKeyDown={(e) => moveKeys(id, e)}
              >
                {/* six dots in a row of three, two deep */}
                <svg width="16" height="8" viewBox="0 0 16 8" aria-hidden="true">
                  {[2, 8, 14].flatMap((cx) => [2, 6].map((cy) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.25" fill="currentColor" />))}
                </svg>
              </button>
              {onEdit?.(id) && (
                <button className="widget-edit" aria-label={`Edit ${w.title}`} title="Edit this widget" onClick={onEdit(id)}>
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M8 1.5l2.5 2.5L4 10.5H1.5V8z" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" fill="none" />
                  </svg>
                </button>
              )}
              {onRemove && (
                <button className="widget-remove" aria-label={`Remove ${w.title}`} title="Remove from this dashboard" onClick={() => onRemove(id)}>
                  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                    <path d="M2 2l6 6M8 2 2 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </button>
              )}
                </>
              )}
              {isResizing && resizing.hint && <span className="widget-hint">{resizing.hint}</span>}
            </div>
          )
        })}
      </div>
      {editing && saved && (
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

/** The widget's box. Reports its real height, which is at least `minHeight` and grows to fit the content. */
function Measure({ id, minHeight, onHeight, corner, children }: { id: string; minHeight: number | null; onHeight: (id: string, px: number) => void; corner?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => onHeight(id, Math.ceil(el.getBoundingClientRect().height))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [id, onHeight])
  return (
    <div className="widget-box" ref={ref} style={minHeight ? { minHeight } : undefined}>
      <div className="widget-content">{children}</div>
      {/* Inside the box, so it sits the same distance from the card's bottom and right edges. */}
      {corner}
    </div>
  )
}
