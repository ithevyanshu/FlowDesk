// The services people depend on, and notices about trouble with them.
import type { Visibility } from './api'

export type ServiceStatus = 'operational' | 'degraded' | 'partial_outage' | 'major_outage'
/** Best first. */
export const SERVICE_STATUSES: ServiceStatus[] = ['operational', 'degraded', 'partial_outage', 'major_outage']
export const SERVICE_STATUS_LABEL: Record<ServiceStatus, string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  partial_outage: 'Partial outage',
  major_outage: 'Major outage',
}

export interface ServiceDefinition {
  id: string
  name: string
  description: string
  position: number
  active: boolean
  visibility: Visibility
}
export interface StatusNotice {
  id: string
  title: string
  /** Not told to customers. */
  visibility?: Visibility
  startedAt: string
  resolvedAt: string | null
  /** How each service is, and the worst it was. */
  services: { id: string; name: string; status: ServiceStatus; peak: ServiceStatus }[]
  /** Newest first. Only the desk is told who wrote them. */
  updates: { id: string; body: string; createdAt: string; author: string | null }[]
  incident: { number: string; title: string } | null
  joined: boolean
  canJoin: boolean
}
export interface StatusPage {
  services: { id: string; name: string; description: string; status: ServiceStatus; subscribed: boolean }[]
  notices: StatusNotice[]
  recent: StatusNotice[]
  historyDays: number
}

export const worstOf = (list: ServiceStatus[]) =>
  list.reduce<ServiceStatus>((a, b) => (SERVICE_STATUSES.indexOf(b) > SERVICE_STATUSES.indexOf(a) ? b : a), 'operational')

/** Each of the last `days` days, oldest first, with the worst a service was on it. */
export function dailyStatus(serviceId: string, notices: StatusNotice[], days: number, now = new Date()) {
  return Array.from({ length: days }, (_, i) => {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i))
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)
    const on = notices.filter((n) => new Date(n.startedAt) < end && (!n.resolvedAt || new Date(n.resolvedAt) >= start))
    return { day: start, status: worstOf(on.flatMap((n) => n.services.filter((s) => s.id === serviceId).map((s) => s.peak))) }
  })
}
