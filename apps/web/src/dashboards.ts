import { api } from './api'
import type { CustomWidgetDef } from './CustomWidget'

/** A user's own dashboards: each has a name and its own set of widgets. Saved on the server. */
export interface Dashboard {
  id: string
  name: string
  /** The widget ids on it, or null for the ones FlowDesk's own dashboard starts with (widgets the user made are added by hand). */
  widgets: string[] | null
}
export interface Dashboards {
  active: string
  list: Dashboard[]
  /** FlowDesk's own dashboards that the user deleted. */
  removed?: string[]
}

/*
 * The signed-in user's settings (/api/me/settings), loaded once and kept here. Reads are synchronous
 * from this copy; writes update it at once and reach the server shortly after, so a drag or a typed
 * name sends one request rather than one per change.
 */
let cache: { userId: string; values: Record<string, unknown> } | null = null
const pending = new Map<string, unknown>()
let timer: ReturnType<typeof setTimeout> | undefined

/** What this browser saved before settings moved to the server. */
const localKeys = (userId: string) =>
  Object.keys(localStorage).filter(
    (k) => k === `flowdesk.dashboards.${userId}` || k === `flowdesk.widgets.${userId}` || k === `flowdesk.dashboard.${userId}` || k.startsWith(`flowdesk.dashboard.${userId}.`),
  )
const settingFor = (userId: string, localKey: string) =>
  localKey === `flowdesk.dashboards.${userId}`
    ? 'dashboards'
    : localKey === `flowdesk.widgets.${userId}`
      ? 'widgets'
      : localKey === `flowdesk.dashboard.${userId}`
        ? 'layout.main'
        : `layout.${localKey.slice(`flowdesk.dashboard.${userId}.`.length)}`

/**
 * Loads the user's settings. The first time, anything this browser had saved is uploaded to the
 * server (only when the server has nothing yet, so another device's setup is never overwritten).
 */
export async function loadUserSettings(userId: string) {
  if (cache?.userId === userId) return
  const values = await api<Record<string, unknown>>('/me/settings')
  const local = localKeys(userId)
  if (local.length && !Object.keys(values).length) {
    for (const k of local) {
      try {
        const name = settingFor(userId, k)
        values[name] = JSON.parse(localStorage.getItem(k)!)
        await api(`/me/settings/${name}`, { method: 'PUT', body: { value: values[name] } })
      } catch {
        // an unreadable entry is skipped
      }
    }
  }
  local.forEach((k) => localStorage.removeItem(k))
  cache = { userId, values }
}

export const getSetting = <T>(name: string): T | undefined => cache?.values[name] as T | undefined

/** Saves a setting; null deletes it. */
export function setSetting(name: string, value: unknown) {
  if (!cache) return
  if (value === null) delete cache.values[name]
  else cache.values[name] = value
  pending.set(name, value)
  clearTimeout(timer)
  timer = setTimeout(flush, 400)
}

function flush(keepalive = false) {
  clearTimeout(timer)
  for (const [name, value] of pending) {
    pending.delete(name)
    const init: RequestInit =
      value === null
        ? { method: 'DELETE', credentials: 'same-origin', keepalive }
        : { method: 'PUT', credentials: 'same-origin', keepalive, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value }) }
    fetch(`/api/me/settings/${name}`, init)
      .then((res) => {
        if (!res.ok) throw new Error(res.statusText)
      })
      .catch(() => console.error(`Could not save the setting ${name}`))
  }
}
// Send what is waiting when the page is closed or hidden.
addEventListener('pagehide', () => flush(true))

/** FlowDesk's own dashboards. The service desk's keeps the id 'main', so its layout keeps the name it has always had. */
const READY_IDS = ['main', 'crm', 'hr', 'me']

/** The user's dashboards, with the ready-made ones they have a use for and haven't deleted. */
export function loadDashboards(ready: { id: string; name: string }[]): Dashboards {
  const saved = getSetting<Dashboards>('dashboards')
  const removed = saved?.removed ?? []
  const own = (saved?.list ?? []).filter((d) => !READY_IDS.includes(d.id) || ready.some((r) => r.id === d.id))
  const list = [...own, ...ready.filter((r) => !own.some((d) => d.id === r.id) && !removed.includes(r.id)).map((r) => ({ id: r.id, name: r.name, widgets: null }))]
  // Whatever was deleted, there's always one to open.
  if (!list.length) list.push({ id: ready[0].id, name: ready[0].name, widgets: null })
  return { active: list.some((d) => d.id === saved?.active) ? saved!.active : list[0].id, list, removed }
}
export const saveDashboards = (d: Dashboards) => setSetting('dashboards', d)

/** The page the user chose to start on, as an address in FlowDesk; null for FlowDesk's own choice. */
export function getHomepage(): string | null {
  const saved = getSetting<unknown>('homepage')
  // Only a page here, and not `/` itself, which leads to the homepage.
  return typeof saved === 'string' && /^\/[^/\\?#]/.test(saved) ? saved : null
}
export const setHomepage = (address: string | null) => setSetting('homepage', address)
export const dashboardAddress = (id: string) => `/dashboards/${id}`

/** The setting that holds a dashboard's layout (the grid reads and writes it). */
export const layoutKey = (dashboardId: string) => `layout.${dashboardId}`

export const newId = () => Math.random().toString(36).slice(2, 10)

/** Widgets the user made. Any of their dashboards can show them. */
export const loadCustomWidgets = () => getSetting<CustomWidgetDef[]>('widgets') ?? []
export const saveCustomWidgets = (defs: CustomWidgetDef[]) => setSetting('widgets', defs)
