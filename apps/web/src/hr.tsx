// Employee records: what the HR pages share. The API decides how much of a record comes back.
import { useContext, useEffect, useId, useMemo, useState } from 'react'
import { api, ApiError, type Page, type User } from './api'
import { useLookup } from './CrmInputs'
import { PortalContext, type Portal } from './nav/addresses'

export type EmploymentType = 'permanent' | 'fixed_term' | 'intern' | 'contractor'
export type EmployeeStatus = 'active' | 'notice' | 'left'
export const TYPE_LABEL: Record<EmploymentType, string> = { permanent: 'Permanent', fixed_term: 'Fixed term', intern: 'Intern', contractor: 'Contractor' }
export const EMPLOYEE_STATUS_LABEL: Record<EmployeeStatus, string> = { active: 'Working here', notice: 'On notice', left: 'Has left' }
const STATE_CLASS: Record<EmployeeStatus, string> = { active: 'resolved', notice: 'on_hold', left: 'sub-cancelled' }

export interface PersonRef {
  id: string
  number: string
  name: string
}
export interface EmployeeListItem extends PersonRef {
  jobTitle: string
  location: string
  workEmail: string | null
  workPhone: string
  department: { id: string; name: string } | null
  manager: PersonRef | null
  /** These come only to the employee, the people above them and HR. */
  type?: EmploymentType
  status?: EmployeeStatus
  joinedOn?: string | null
  probationEndsOn?: string | null
  lastWorkingDay?: string | null
}
export interface Employee extends EmployeeListItem {
  reports: (PersonRef & { jobTitle: string })[]
  account?: { id: string; name: string; email: string; active: boolean } | null
  /** For HR: the candidate they were hired as. */
  candidateId?: string | null
  self: boolean
  seesPrivate: boolean
  canEdit: boolean
  updatedAt?: string
  /** For HR: whose working days they follow, when not the workspace's. */
  calendarId?: string | null
}
/** An account an employee can be linked to. */
export interface Account {
  id: string
  name: string
  email: string
  /** The employee it belongs to already. */
  employee: string | null
}
export interface HrMe {
  hr: boolean
  number: string | null
  team: number
  openCorrections: number
}
export interface Department {
  id: string
  name: string
  people: number
}
export interface HrLogEntry {
  id: string
  actor: string
  action: string
  changes: Record<string, { from: unknown; to: unknown }>
  createdAt: string
}
export interface Correction {
  id: string
  message: string
  state: 'open' | 'done' | 'declined'
  reply: string | null
  createdAt: string
  decidedAt: string | null
  decidedBy: string | null
  employee: { number: string; name: string }
}

export type PrivateDetails = Partial<Record<(typeof PRIVATE_FIELDS)[number]['key'], string>>
export const PRIVATE_FIELDS = [
  { key: 'dateOfBirth', label: 'Date of birth', type: 'date' },
  { key: 'homeAddress', label: 'Home address', long: true },
  { key: 'emergencyName', label: 'Emergency contact' },
  { key: 'emergencyRelation', label: 'Their relation' },
  { key: 'emergencyPhone', label: 'Their phone', type: 'tel' },
  { key: 'bankHolder', label: 'Name on the bank account' },
  { key: 'bankName', label: 'Bank and branch' },
  { key: 'bankAccount', label: 'Account number' },
  { key: 'bankIfsc', label: 'IFSC' },
  { key: 'pan', label: 'PAN' },
  { key: 'uan', label: 'UAN' },
  { key: 'esiNumber', label: 'ESI number' },
] as const satisfies readonly { key: string; label: string; type?: string; long?: boolean }[]

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
export const formatDay = (d: string | null | undefined) => (d ? day.format(new Date(`${d}T00:00:00Z`)) : null)

/** `joinedOn`: someone who hasn't started yet is added early, so say when they do. */
export function EmployeeState({ status, joinedOn }: { status: EmployeeStatus; joinedOn?: string | null }) {
  const [today] = useState(() => new Date().toLocaleDateString('en-CA'))
  return <span className={`state ${STATE_CLASS[status]}`}>{status === 'active' && joinedOn && joinedOn > today ? `Starts ${formatDay(joinedOn)}` : EMPLOYEE_STATUS_LABEL[status]}</span>
}

/** Back to the home of the HR pages, on the side the page is open in. */
export const useHrHome = () => ({ to: '/hr', label: useContext(PortalContext) === 'employee' ? 'Home' : 'HR home' })

/**
 * Who the person signed in is in the records. Someone in HR is an employee like any other in the
 * employee portal, and HR alone in the HR portal, so neither shows what's for the other.
 */
export const hrMeAt = (at: Portal | null, me: HrMe): HrMe => (at === 'employee' ? { ...me, hr: false, openCorrections: 0 } : at === 'hr' ? { ...me, number: null } : me)
export function useHrMe() {
  const at = useContext(PortalContext)
  const [me, setMe] = useState<HrMe | null>(null)
  useEffect(() => {
    api<HrMe>('/hr/me')
      .then(setMe)
      .catch(() => {})
  }, [])
  return useMemo(() => me && hrMeAt(at, me), [me, at])
}

/** The person signed in, with what they have in HR once it's known: it decides which of HR's pages their menu has. */
export function useOwnHr(user: User): User {
  const [mine, setMine] = useState<{ of: string; me: HrMe } | null>(null)
  const { id, hrEnabled } = user
  useEffect(() => {
    if (!hrEnabled) return
    let current = true
    api<HrMe>('/hr/me')
      .then((me) => current && setMine({ of: id, me }))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [id, hrEnabled])
  const me = hrEnabled && mine?.of === id ? mine.me : null
  return useMemo(() => (me ? { ...user, hrRecord: !!me.number, hrTeam: me.hr || me.team > 0 } : user), [user, me])
}

export const personText = (p: { name: string; number: string }) => `${p.name} (${p.number})`
const PICKED = /(?:^|\()(EMP\d{7,})\)?\s*$/i

/** Picks a colleague by name or number: suggestions come as you type. */
export function EmployeePicker({ label, name, initial, exclude, hint }: { label: string; name: string; initial?: PersonRef | null; exclude?: string; hint?: string }) {
  const list = useId()
  const [value, setValue] = useState(initial ? personText(initial) : '')
  const q = PICKED.test(value) ? '' : value.trim()
  const found = useLookup(q, () => api<Page<EmployeeListItem>>(`/hr/employees?pageSize=10&q=${encodeURIComponent(q)}`).then((p) => p.items), [])
  return (
    <label>
      {label}
      <input name={name} list={list} value={value} onChange={(e) => setValue(e.target.value)} placeholder="Name or number" autoComplete="off" maxLength={230} />
      <datalist id={list}>
        {found
          .filter((p) => p.number !== exclude)
          .map((p) => (
            <option key={p.id} value={personText(p)} />
          ))}
      </datalist>
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

/** The number of the person typed or picked: a name works when only one person has it. */
export async function readEmployee(text: string): Promise<string | null> {
  const typed = text.trim()
  if (!typed) return null
  const picked = PICKED.exec(typed)?.[1]
  if (picked) return picked.toUpperCase()
  const { items } = await api<Page<EmployeeListItem>>(`/hr/employees?pageSize=10&q=${encodeURIComponent(typed)}`)
  const same = items.filter((p) => p.name.toLowerCase() === typed.toLowerCase())
  if (same.length === 1) return same[0].number
  throw new ApiError(400, same.length ? `More than one person is called “${typed}”: pick one from the list` : `Nobody here is called “${typed}”: pick someone from the list`)
}

const FIELD_LABEL: Record<string, string> = {
  name: 'name',
  workEmail: 'work email',
  workPhone: 'work phone',
  jobTitle: 'job title',
  departmentId: 'department',
  location: 'location',
  managerId: 'manager',
  userId: 'account',
  type: 'type',
  status: 'status',
  joinedOn: 'joining date',
  probationEndsOn: 'end of probation',
  lastWorkingDay: 'last working day',
  calendarId: 'calendar',
  ...Object.fromEntries(PRIVATE_FIELDS.map((f) => [f.key, f.key === 'pan' || f.key === 'uan' || f.key === 'esiNumber' || f.key === 'bankIfsc' ? f.label : f.label.toLowerCase()])),
}

/** An entry of the HR log in words, after the name of who did it. */
export function describeHr({ action, changes }: HrLogEntry): string {
  const text = (key: string, value: unknown) => {
    if (value === null || value === undefined || value === '') return 'nothing'
    if (key === 'status') return EMPLOYEE_STATUS_LABEL[value as EmployeeStatus].toLowerCase()
    if (key === 'type') return TYPE_LABEL[value as EmploymentType].toLowerCase()
    return /^\d{4}-\d\d-\d\d$/.test(String(value)) ? formatDay(String(value))! : String(value)
  }
  const one = Object.values(changes)[0]
  switch (action) {
    case 'created':
      return 'added the record'
    case 'updated':
      return `changed ${Object.entries(changes)
        .map(([k, v]) => `${FIELD_LABEL[k] ?? k} ${text(k, v.from) === 'nothing' ? '' : `from ${text(k, v.from)} `}to ${text(k, v.to)}`)
        .join(', ')}`
    case 'private_opened':
      return 'opened the private details'
    case 'private_changed':
      return `changed private details: ${Object.keys(changes)
        .map((k) => FIELD_LABEL[k] ?? k)
        .join(', ')}`
    case 'password_reset':
      return 'reset the password of their account'
    case 'correction_done':
      return 'made a correction they asked for'
    case 'correction_declined':
      return 'declined a correction they asked for'
    case 'hr_first':
      return `turned employee records on and gave ${String(one?.to)} the HR role`
    case 'hr_given':
      return `gave ${String(one?.to)} the HR role`
    case 'hr_taken':
      return `took the HR role from ${String(one?.from)}`
    case 'department_added':
      return `added the department ${String(one?.to)}`
    case 'department_renamed':
      return `renamed the department ${String(one?.from)} to ${String(one?.to)}`
    case 'department_removed':
      return `removed the department ${String(one?.from)}`
    case 'leave_adjusted':
      return `corrected the balance of ${Object.keys(changes)[0]} by ${String(one?.to)}`
    case 'leave_entered':
      return `entered leave: ${Object.keys(changes)[0]}, ${String(one?.to)}`
    case 'leave_type_added':
      return `added the leave type ${String(one?.to)}`
    case 'leave_type_changed':
      return `changed the leave type ${String(one?.from)}`
    case 'leave_opening_imported':
      // In one person's log, the balances by type; in HR's, how many the file had.
      return changes.entries
        ? `brought in ${String(changes.entries.to)} opening leave balances`
        : `brought in opening leave balances: ${Object.entries(changes)
            .map(([type, c]) => `${type} ${String(c.to)}`)
            .join(', ')}`
    case 'attendance_set':
      return one?.to ? `set the attendance of ${formatDay(Object.keys(changes)[0])} to ${String(one.to)}` : `cleared the attendance of ${formatDay(Object.keys(changes)[0])}`
    case 'attendance_imported':
      return `brought in ${String(changes.days?.to)} days of attendance${changes.period ? `, ${String(changes.period.to).split(' to ').map(formatDay).join(' to ')}` : ''}`
    case 'payroll_exported':
      return `took the payroll file for ${String(one?.to)}`
    case 'pay_opened':
      return 'opened their pay'
    case 'pay_changed':
      return `changed their pay from ${formatDay(String(one?.to))}`
    case 'pay_extra_added':
      return `added a one-off amount to their pay for ${String(one?.to)}`
    case 'pay_extra_removed':
      return `removed a one-off amount from their pay for ${String(one?.from)}`
    case 'pay_component_added':
      return `added ${String(one?.to)} to the parts of pay`
    case 'pay_component_changed':
      return `changed ${String(one?.to)}, a part of pay`
    case 'pay_rate_added':
      return `entered a pay rate from ${formatDay(String(one?.to))}`
    case 'pay_rate_removed':
      return `removed the pay rate from ${formatDay(String(one?.from))}`
    case 'pay_run_started':
      return `started pay for ${String(one?.to)}`
    case 'pay_run_opened':
      return `opened everyone’s pay for ${String(one?.to)}`
    case 'pay_run_finished':
      return `finished pay for ${String(one?.to)}`
    case 'pay_run_discarded':
      return `discarded the unfinished pay for ${String(one?.from)}`
    case 'pay_report_taken':
      return `took a pay file (${Object.keys(changes)[0]}) for ${String(one?.to)}`
    case 'cycle_opened':
      return `started the review round ${String(one?.to)}`
    case 'cycle_closed':
      return `closed the review round ${String(one?.to)}`
    case 'review_finished':
      return `finished their review, ${String(one?.to)}`
    case 'review_read':
      return `opened their review, ${String(one?.to)}`
    case 'opening_added':
      return `added the opening ${String(one?.to)}`
    case 'opening_changed':
      return `changed the opening ${String(one?.to)}`
    case 'offer_made':
      return `recorded an offer for ${String(one?.to)}`
    case 'candidate_hired':
      return `hired them for ${String(one?.to)}`
    case 'candidate_deleted':
      return `deleted a candidate for ${String(one?.to)}`
    case 'candidates_deleted':
      return `deleted ${String(one?.to)} candidates kept long enough`
    case 'checklist_added':
    case 'checklist_changed':
      return `${action === 'checklist_added' ? 'added' : 'changed'} the checklist ${String(one?.to)}`
    case 'checklist_removed':
      return `removed the checklist ${String(one?.from)}`
    case 'checklist_started':
      return `started the checklist ${String(one?.to)}`
    case 'document_added':
      return `added the document ${String(one?.to)}`
    case 'document_opened':
      return `opened the document ${String(one?.to)}`
    case 'document_changed':
      return `changed the document ${String(one?.to)}`
    case 'document_removed':
      return `deleted the document ${String(one?.from)}`
    case 'account_off':
      return 'switched their account off, as they have left'
    case 'account_kept':
      return `left their account on: they’re the only ${one?.to === 'hr' ? 'person in HR' : 'admin'} who can sign in`
    case 'record_deleted':
      return `deleted the record ${String(one?.from)}`
    case 'settings_changed':
      return 'changed the HR settings'
    case 'calendar_added':
      return `added the calendar ${String(one?.to)}`
    case 'holiday_changed':
      return `${one?.to ? `set the holiday ${String(one.to)}` : `removed the holiday ${String(one?.from)}`} (${Object.keys(changes)[0]})`
    default:
      return action.replaceAll('_', ' ')
  }
}
