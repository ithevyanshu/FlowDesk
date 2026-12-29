import { useEffect, useState } from 'react'
import { api } from '../../api'
import { EMPLOYEE_STATUS_LABEL, EmployeePicker, readEmployee, TYPE_LABEL, type Department, type Employee, type EmployeeStatus } from '../../hr'

interface Account {
  id: string
  name: string
  email: string
  /** The employee it belongs to already. */
  employee: string | null
}

/** Every field of a record but the private details, for HR. */
export function EmployeeFields({ employee }: { employee?: Employee }) {
  const [departments, setDepartments] = useState<Department[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [calendars, setCalendars] = useState<{ id: string; name: string; usual: boolean }[]>([])
  const [status, setStatus] = useState<EmployeeStatus>(employee?.status ?? 'active')
  useEffect(() => {
    api<Department[]>('/hr/departments')
      .then(setDepartments)
      .catch(() => {})
    api<Account[]>('/hr/accounts')
      .then(setAccounts)
      .catch(() => {})
    api<{ id: string; name: string; usual: boolean }[]>('/hr/calendars')
      .then(setCalendars)
      .catch(() => {})
  }, [])
  // Their own account stays choosable once it's switched off.
  const mine = employee?.account
  const free = accounts.filter((a) => !a.employee || a.id === mine?.id)
  const choices = mine && !free.some((a) => a.id === mine.id) ? [mine, ...free] : free
  const units = employee?.department && !departments.some((d) => d.id === employee.department!.id) ? [employee.department, ...departments] : departments
  return (
    <>
      <label>
        Name
        <input name="name" required minLength={2} maxLength={200} defaultValue={employee?.name} />
      </label>
      <label>
        Job title
        <input name="jobTitle" maxLength={200} defaultValue={employee?.jobTitle} />
      </label>
      <label>
        Department
        <select name="departmentId" key={`department:${units.length}`} defaultValue={employee?.department?.id ?? ''}>
          <option value="">None</option>
          {units.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
      <EmployeePicker label="Manager" name="manager" initial={employee?.manager} exclude={employee?.number} hint="Everyone above them sees their employment details, but not their private ones." />
      <label>
        Location
        <input name="location" maxLength={200} defaultValue={employee?.location} />
      </label>
      <label>
        Work email
        <input name="workEmail" type="email" maxLength={320} defaultValue={employee?.workEmail ?? ''} />
      </label>
      <label>
        Work phone
        <input name="workPhone" type="tel" maxLength={60} defaultValue={employee?.workPhone} />
      </label>
      <label>
        FlowDesk account
        <select name="userId" key={`account:${choices.length}`} defaultValue={mine?.id ?? ''}>
          <option value="">None yet</option>
          {choices.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.email})
            </option>
          ))}
        </select>
        <span className="hint">Whoever signs in with it sees this whole record, private details included. Check it’s theirs.</span>
      </label>
      <label>
        Type
        <select name="type" defaultValue={employee?.type ?? 'permanent'}>
          {Object.entries(TYPE_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label>
        Joining date
        <input name="joinedOn" type="date" defaultValue={employee?.joinedOn ?? ''} />
        <span className="hint">Until then, only HR and their managers see them.</span>
      </label>
      <label>
        Probation ends
        <input name="probationEndsOn" type="date" defaultValue={employee?.probationEndsOn ?? ''} />
      </label>
      {calendars.length > 1 && (
        <label>
          Working days and holidays
          <select name="calendarId" defaultValue={employee?.calendarId ?? ''}>
            <option value="">The usual ones ({calendars.find((c) => c.usual)?.name})</option>
            {calendars
              .filter((c) => !c.usual || c.id === employee?.calendarId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {employee && (
        <label>
          Status
          <select name="status" value={status} onChange={(e) => setStatus(e.target.value as EmployeeStatus)}>
            {Object.entries(EMPLOYEE_STATUS_LABEL).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          {status === 'left' && employee.status !== 'left' && <span className="hint">They leave the directory. Their account stays on until an admin switches it off, and people who report to them need a new manager.</span>}
        </label>
      )}
      {(status !== 'active' || employee?.lastWorkingDay) && (
        <label>
          Last working day
          <input name="lastWorkingDay" type="date" required={status === 'left'} defaultValue={employee?.lastWorkingDay ?? ''} />
        </label>
      )}
    </>
  )
}

/** What EmployeeFields hold, for a request body. */
export async function readEmployeeForm(form: FormData) {
  const text = (k: string) => (form.has(k) ? String(form.get(k)).trim() : undefined)
  const orNone = (k: string) => (form.has(k) ? text(k) || null : undefined)
  return {
    name: text('name'),
    jobTitle: text('jobTitle'),
    departmentId: orNone('departmentId'),
    manager: await readEmployee(text('manager') ?? ''),
    location: text('location'),
    workEmail: orNone('workEmail'),
    workPhone: text('workPhone'),
    userId: orNone('userId'),
    type: text('type'),
    joinedOn: orNone('joinedOn'),
    probationEndsOn: orNone('probationEndsOn'),
    calendarId: orNone('calendarId'),
    status: text('status'),
    lastWorkingDay: orNone('lastWorkingDay'),
  }
}
