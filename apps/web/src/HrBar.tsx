import { isHr, isSales, isStaff, type User } from './api'
import { useHrMe } from './hr'
import { useRecordVisits } from './nav/modules'
import { initNav } from './nav/navStore'
import { SectionBar } from './SectionBar'

/** The HR portal's bar: someone's own leave, attendance and pay, and for HR and managers their people's. */
export function HrBar({ user, onSignedOut, onChanged }: { user: User; onSignedOut: () => void; onChanged: (user: User) => void }) {
  initNav(user.id)
  useRecordVisits(user)
  const me = useHrMe()
  const hr = isHr(user)
  const leads = hr || !!me?.team
  const links = [
    { to: '/hr', label: 'Home', end: true },
    { to: '/people', label: 'People', end: true },
    // Without an employee record there's nothing of their own to see.
    ...(me?.number ? [{ to: '/people/leave', label: 'Leave' }] : leads ? [{ to: '/people/leave/team', label: 'Leave' }] : []),
    ...(me?.number ? [{ to: '/people/attendance', label: 'Attendance' }] : leads ? [{ to: '/people/attendance/team', label: 'Attendance' }] : []),
    ...(me?.number ? [{ to: '/people/payslips', label: 'Payslips' }] : []),
    ...(me?.number || hr ? [{ to: '/people/reviews', label: 'Reviews' }] : []),
    ...(leads ? [{ to: '/people/openings', label: 'Hiring' }] : []),
    ...(hr ? [{ to: '/people/payroll', label: 'Payroll' }] : []),
  ]
  const away = isStaff(user) ? { to: '/', label: 'Service desk' } : isSales(user) ? { to: '/crm', label: 'CRM' } : { to: '/portal', label: 'Self-service portal' }
  return <SectionBar user={user} name="HR" home="/hr" links={links} away={[away]} onSignedOut={onSignedOut} onChanged={onChanged} />
}
