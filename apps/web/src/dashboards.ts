import type { CustomWidgetDef } from './CustomWidget'

/** A user's own dashboards: each has a name and its own set of widgets. Kept in this browser. */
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

/** The first dashboard keeps the id 'main' so its layout stays under the key it has always had. */
const MAIN: Dashboard = { id: 'main', name: 'Service desk', widgets: null }

const keyFor = (userId: string) => `flowdesk.dashboards.${userId}`

export function loadDashboards(userId: string, mainName: string): Dashboards {
  try {
    const saved = JSON.parse(localStorage.getItem(keyFor(userId)) ?? 'null') as Dashboards | null
    if (saved?.list?.length) return saved
  } catch {
    // fall through to the default
  }
  return { active: 'main', list: [{ ...MAIN, name: mainName }] }
}

export function saveDashboards(userId: string, d: Dashboards) {
  localStorage.setItem(keyFor(userId), JSON.stringify(d))
}

/** Where a dashboard's layout is stored (the grid owns that key). */
export const layoutKey = (userId: string, dashboardId: string) =>
  dashboardId === 'main' ? `flowdesk.dashboard.${userId}` : `flowdesk.dashboard.${userId}.${dashboardId}`

export const newId = () => Math.random().toString(36).slice(2, 10)

/** Widgets the user made. Any of their dashboards can show them. */
const widgetsKey = (userId: string) => `flowdesk.widgets.${userId}`
export function loadCustomWidgets(userId: string): CustomWidgetDef[] {
  try {
    return (JSON.parse(localStorage.getItem(widgetsKey(userId)) ?? '[]') as CustomWidgetDef[]) ?? []
  } catch {
    return []
  }
}
export const saveCustomWidgets = (userId: string, defs: CustomWidgetDef[]) => localStorage.setItem(widgetsKey(userId), JSON.stringify(defs))
