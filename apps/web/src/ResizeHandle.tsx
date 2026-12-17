import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { PANEL_LIMITS, maxWidth, panelWidth, setPanelWidth, type PanelSide } from './panelWidths'

/**
 * The draggable inner edge of a pinned panel. Drag it, or focus it and use the arrow keys
 * (Shift for bigger steps, Home and End for the limits); a double-click puts the width back.
 */
export function ResizeHandle({ side, label }: { side: PanelSide; label: string }) {
  const [width, setWidth] = useState(() => panelWidth(side))
  // The nav grows to the right, the Agent Panel to the left.
  const direction = side === 'nav' ? 1 : -1
  const limits = PANEL_LIMITS[side]

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    try {
      handle.setPointerCapture(event.pointerId)
    } catch {
      // No capture (a pointer that is already gone): the drag still follows while over the handle.
    }
    const startX = event.clientX
    const startWidth = panelWidth(side)
    let last = startWidth
    document.documentElement.classList.add('resizing')
    const move = (e: globalThis.PointerEvent) => {
      last = setPanelWidth(side, startWidth + (e.clientX - startX) * direction, false)
      setWidth(last)
    }
    const end = () => {
      setPanelWidth(side, last)
      document.documentElement.classList.remove('resizing')
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
  }

  function key(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 64 : 16
    const moves: Record<string, number> = {
      ArrowLeft: width - step * direction,
      ArrowRight: width + step * direction,
      Home: limits.min,
      End: maxWidth(side),
    }
    if (!(event.key in moves)) return
    event.preventDefault()
    setWidth(setPanelWidth(side, moves[event.key]!))
  }

  return (
    <div
      className={`resize-handle ${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onPointerDown={start}
      onKeyDown={key}
      onDoubleClick={() => setWidth(setPanelWidth(side, limits.initial))}
    />
  )
}
