import { useSyncExternalStore } from 'react'

/** The desk's Agent Panel: open or closed, and pinned (docked beside the page) or floating over it. */
interface PanelState {
  open: boolean
  pinned: boolean
}

const KEY = 'flowdesk.agentPanel'
const listeners = new Set<() => void>()

function read(): PanelState {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PanelState>
    return { open: !!saved.open, pinned: saved.pinned !== false }
  } catch {
    return { open: false, pinned: true }
  }
}

let state = read()

export function setAgentPanel(patch: Partial<PanelState>) {
  state = { ...state, ...patch }
  localStorage.setItem(KEY, JSON.stringify(state))
  listeners.forEach((l) => l())
}

export function useAgentPanel() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
  )
}
