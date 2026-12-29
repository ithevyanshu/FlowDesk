import { useSyncExternalStore } from 'react'
import { menuAddress } from './addresses'

/** A place in the app: a module, a ticket or an article. */
export interface Entry {
  path: string
  label: string
  /** Secondary text, such as a ticket number. */
  meta?: string
}
export interface Visit extends Entry {
  at: number
}
export type NavTab = 'modules' | 'favorites' | 'history'

interface State {
  pinned: boolean
  tab: NavTab
  favorites: Entry[]
  history: Visit[]
}

const HISTORY_MAX = 25
const empty: State = { pinned: false, tab: 'modules', favorites: [], history: [] }

let key = ''
let state: State = empty
const listeners = new Set<() => void>()

function persist(next: State) {
  state = next
  if (key) localStorage.setItem(key, JSON.stringify(next))
  listeners.forEach((l) => l())
}

/** Load the navigation state of the signed-in user (favorites, history and pin are per user). */
export function initNav(userId: string) {
  const k = `flowdesk.nav.${userId}`
  if (k === key) return
  key = k
  try {
    const saved = { ...empty, ...(JSON.parse(localStorage.getItem(k) ?? 'null') as Partial<State> | null) }
    const moved = <T extends Entry>(entries: T[]) => entries.map((e) => ({ ...e, path: menuAddress(e.path) }))
    state = { ...saved, favorites: moved(saved.favorites), history: moved(saved.history) }
  } catch {
    state = empty
  }
  listeners.forEach((l) => l())
}

// Portals open in tabs of their own: without this, the last tab to save would undo the others' stars and history.
window.addEventListener('storage', (e) => {
  if (!key || e.key !== key || !e.newValue) return
  try {
    state = { ...empty, ...(JSON.parse(e.newValue) as Partial<State>) }
    listeners.forEach((l) => l())
  } catch {
    // Not ours: keep what this tab has.
  }
})

export function useNav() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

export const setPinned = (pinned: boolean) => persist({ ...state, pinned })
export const setTab = (tab: NavTab) => persist({ ...state, tab })

export const isFavorite = (path: string) => state.favorites.some((f) => f.path === path)
export function toggleFavorite(entry: Entry) {
  persist({
    ...state,
    favorites: isFavorite(entry.path) ? state.favorites.filter((f) => f.path !== entry.path) : [...state.favorites, entry],
  })
}

/** Record a visit. A later call for the same path (with a better label, once a ticket loads) updates it. */
export function recordVisit(visit: Entry) {
  // The CRM workspace shares this history, which only the desk shows.
  const entry = { ...visit, path: menuAddress(visit.path) }
  const rest = state.history.filter((h) => h.path !== entry.path)
  const prev = state.history.find((h) => h.path === entry.path)
  if (prev && prev.label === entry.label && prev.meta === entry.meta && state.history[0]?.path === entry.path) return
  // Keep a favorite's label in step with the page's current name.
  const favorites = state.favorites.map((f) => (f.path === entry.path ? { ...f, label: entry.label, meta: entry.meta } : f))
  persist({ ...state, favorites, history: [{ ...entry, at: Date.now() }, ...rest].slice(0, HISTORY_MAX) })
}

export const clearHistory = () => persist({ ...state, history: [] })
