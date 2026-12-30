// Reports people make for themselves (apps/api/src/saved-reports).
import { formatDate } from './api'
import type { RuleTable } from './notificationRules'

export interface ReportDefinition {
  table: RuleTable
  conditions: string
  kind: 'list' | 'summary'
  columns: string[]
  sort: { key: string; dir: 'asc' | 'desc' } | null
  groupBy: string
  period: 'day' | 'week' | 'month'
  measure: 'count' | 'sum' | 'average'
  measureOf: string
}
export interface ReportSchedule {
  every: 'day' | 'weekday' | 'week' | 'month'
  weekday: number
  day: number
  hour: number
  userIds: string[]
}
export interface SavedReport {
  id: string
  name: string
  definition: ReportDefinition
  shared: boolean
  /** Null for people who can't change the report. */
  schedule: ReportSchedule | null
  nextRunAt: string | null
  lastSentAt: string | null
  lastError: string | null
  updatedAt: string
  owner: string
  mine: boolean
  canChange: boolean
  sentToMe: boolean
}
export interface ReportColumn {
  key: string
  label: string
  kind: 'text' | 'number' | 'date' | 'day'
}
export type ReportCell = string | number | null
export type ReportResult =
  | { kind: 'list'; columns: ReportColumn[]; rows: { ref: string; cells: ReportCell[] }[]; total: number }
  | { kind: 'summary'; by: string; measure: string; rows: { label: string; value: number; count: number }[]; total: number; value: number }

const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium' })
export function sayCell(cell: ReportCell, kind: ReportColumn['kind']) {
  if (cell === null) return ''
  if (kind === 'date') return formatDate(String(cell))
  if (kind === 'day') return day.format(new Date(cell))
  return typeof cell === 'number' ? cell.toLocaleString('en-IN') : cell
}

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const hourLabel = (h: number) => `${h % 12 || 12}:00 ${h < 12 ? 'am' : 'pm'}`
