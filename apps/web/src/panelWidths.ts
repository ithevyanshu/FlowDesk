/**
 * Widths of the pinned side panels, dragged by their inner edge and remembered per browser.
 * They live as CSS variables on <html>, so the layout and the panels read the same number.
 */
export type PanelSide = 'nav' | 'agent'

export const PANEL_LIMITS: Record<PanelSide, { min: number; max: number; initial: number; variable: string }> = {
  nav: { min: 220, max: 420, initial: 272, variable: '--nav-width' },
  agent: { min: 320, max: 640, initial: 380, variable: '--panel-width' },
}

/** The page between the panels keeps at least this much room. */
const MIN_PAGE = 480
const KEY = 'flowdesk.panelWidths'

function saved(): Partial<Record<PanelSide, number>> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<PanelSide, number>>
  } catch {
    return {}
  }
}

export function panelWidth(side: PanelSide): number {
  const limits = PANEL_LIMITS[side]
  const width = saved()[side]
  return typeof width === 'number' ? Math.min(limits.max, Math.max(limits.min, width)) : limits.initial
}

/** The widest a panel may go now: its own limit, less what the other panel and the page need. */
export function maxWidth(side: PanelSide): number {
  const other: PanelSide = side === 'nav' ? 'agent' : 'nav'
  const otherOpen = other === 'nav' ? !!document.querySelector('.side-nav') : !!document.querySelector('.agent-panel.pinned:not([hidden])')
  const room = window.innerWidth - MIN_PAGE - (otherOpen ? panelWidth(other) : 0)
  return Math.max(PANEL_LIMITS[side].min, Math.min(PANEL_LIMITS[side].max, room))
}

export function setPanelWidth(side: PanelSide, width: number, persist = true): number {
  const next = Math.round(Math.min(maxWidth(side), Math.max(PANEL_LIMITS[side].min, width)))
  document.documentElement.style.setProperty(PANEL_LIMITS[side].variable, `${next}px`)
  if (persist) localStorage.setItem(KEY, JSON.stringify({ ...saved(), [side]: next }))
  return next
}

/** Puts the remembered widths in place; called once at start-up. */
export function applyPanelWidths() {
  for (const side of Object.keys(PANEL_LIMITS) as PanelSide[]) {
    document.documentElement.style.setProperty(PANEL_LIMITS[side].variable, `${panelWidth(side)}px`)
  }
}
