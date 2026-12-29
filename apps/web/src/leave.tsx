// Leave: what its pages share.
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from './api'
import { formatDay, type PersonRef } from './hr'

export type LeaveStateName = 'pending' | 'approved' | 'declined' | 'cancelled'
export const LEAVE_STATE_LABEL: Record<LeaveStateName, string> = { pending: 'Waiting', approved: 'Approved', declined: 'Declined', cancelled: 'Cancelled' }
const STATE_CLASS: Record<LeaveStateName, string> = { pending: 'on_hold', approved: 'resolved', declined: 'sub-cancelled', cancelled: 'sub-cancelled' }
export const LeaveState = ({ state }: { state: LeaveStateName }) => <span className={`state ${STATE_CLASS[state]}`}>{LEAVE_STATE_LABEL[state]}</span>

export interface LeaveSpan {
  fromDay: string
  toDay: string
  halfStart: boolean
  halfEnd: boolean
}
export interface LeaveRequest extends LeaveSpan {
  id: string
  number: string
  employee: PersonRef
  type: string
  days: number
  state: LeaveStateName
  decidedBy: string | null
  createdAt: string
  /** These come only to the employee and HR. */
  reason?: string
  note?: string
  /** On the list of those waiting: whether it's this person's to decide, and who else is away then. */
  yours?: boolean
  approver?: string
  alsoAway?: string[]
}
export interface LeaveBalance {
  typeId: string
  name: string
  paid: boolean
  halfDays: boolean
  documentNeeded: boolean
  yearlyDays: number | null
  balance: number | null
  pending: number
  usable: boolean
}
export interface MyLeave {
  year: { from: string; to: string }
  balances: LeaveBalance[]
  requests: LeaveRequest[]
  approver: string
  standIn: PersonRef | null
}
export interface LeaveEntry {
  id: string
  type: string
  kind: 'opening' | 'accrued' | 'lapsed' | 'used' | 'returned' | 'adjusted'
  days: number
  day: string
  reason: string
  request: string | null
  actor: string
}
export const ENTRY_LABEL: Record<LeaveEntry['kind'], string> = { opening: 'Before FlowDesk', accrued: 'Credited', lapsed: 'Lapsed', used: 'Taken', returned: 'Given back', adjusted: 'Corrected by HR' }

/** Today here, as YYYY-MM-DD. */
export const todayText = () => new Date().toLocaleDateString('en-CA')
export const daysText = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`
export function spanText(s: LeaveSpan) {
  const one = s.fromDay === s.toDay
  if (one) return `${formatDay(s.fromDay)}${s.halfStart ? ', second half' : s.halfEnd ? ', first half' : ''}`
  return `${formatDay(s.fromDay)}${s.halfStart ? ' (second half)' : ''} to ${formatDay(s.toDay)}${s.halfEnd ? ' (first half)' : ''}`
}

/** Loads one thing, and again when asked. The API's own words when it can't. */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  useEffect(() => {
    if (!path) return
    let current = true
    api<T>(path)
      .then((d) => current && (setError(''), setData(d)))
      .catch((e) => current && setError(e instanceof ApiError && e.status < 500 ? e.message : 'Could not load this page. Try again.'))
    return () => {
      current = false
    }
  }, [path, version])
  return { data, setData, error, reload }
}
