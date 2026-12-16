import { api } from './api'
import type { CustomWidgetDef } from './CustomWidget'

/** A user's own dashboards: each has a name and its own set of widgets. Saved on the server. */
export interface Dashboard {
  id: string
  name: string
  /** The widget ids on it, or null for every built-in widget (widgets the user made are added by hand). */
  widgets: string[] | null
}
export interface Dashboards {
  active: string
  list: Dashboard[]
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

/** The first dashboard keeps the id 'main', so its layout keeps the name it has always had. */
export function loadDashboards(mainName: string): Dashboards {
  const saved = getSetting<Dashboards>('dashboards')
  return saved?.list?.length ? saved : { active: 'main', list: [{ id: 'main', name: mainName, widgets: null }] }
}
export const saveDashboards = (d: Dashboards) => setSetting('dashboards', d)

/** The setting that holds a dashboard's layout (the grid reads and writes it). */
export const layoutKey = (dashboardId: string) => `layout.${dashboardId}`

export const newId = () => Math.random().toString(36).slice(2, 10)

/** Widgets the user made. Any of their dashboards can show them. */
export const loadCustomWidgets = () => getSetting<CustomWidgetDef[]>('widgets') ?? []
export const saveCustomWidgets = (defs: CustomWidgetDef[]) => setSetting('widgets', defs)
