import { isHr, isSales, type User, usesDesk } from './api'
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
    { to: '/hr/people', label: 'People' },
    // Without an employee record there's nothing of their own to see.
    ...(me?.number ? [{ to: '/hr/leave', label: 'Leave' }] : leads ? [{ to: '/hr/leave/team', label: 'Leave' }] : []),
    ...(me?.number ? [{ to: '/hr/attendance', label: 'Attendance' }] : leads ? [{ to: '/hr/attendance/team', label: 'Attendance' }] : []),
    ...(me?.number ? [{ to: '/hr/payslips', label: 'Payslips' }] : []),
    ...(me?.number || hr ? [{ to: '/hr/reviews', label: 'Reviews' }] : []),
    ...(leads ? [{ to: '/hr/openings', label: 'Hiring' }] : []),
    ...(hr ? [{ to: '/hr/payroll', label: 'Payroll' }] : []),
  ]
  const away = usesDesk(user) ? { to: '/dashboards', label: 'Service desk' } : isSales(user) ? { to: '/crm', label: 'CRM' } : { to: '/portal', label: 'Self-service portal' }
  return <SectionBar user={user} name="HR" home="/hr" links={links} away={[away]} onSignedOut={onSignedOut} onChanged={onChanged} />
}
