// Time spent on tickets and subtasks.
export interface TimeEntry {
  id: string
  minutes: number
  /** YYYY-MM-DD */
  workDate: string
  note: string
  billable: boolean
  person: { id: string; name: string }
  /** Set on a ticket's list when it was logged on one of its subtasks. */
  subtask: string | null
  canEdit: boolean
}
export interface RunningTimer {
  startedAt: string
  record: string
}
export interface RecordTime {
  entries: TimeEntry[]
  total: number
  subtasks: number
  canLog: boolean
  required: boolean
  timer: RunningTimer | null
}

/** 95 is "1 h 35 min". */
export function duration(minutes: number) {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return [h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(' ')
}

/** A day as the date inputs and the API write it, in local time. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const showDay = (day: string) => new Date(`${day}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
export const recordPath = (number: string) => (number.startsWith('TASK') ? `/subtasks/${number}` : `/tickets/${number}`)
