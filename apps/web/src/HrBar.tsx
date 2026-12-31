import { isHr, isSales, type User, usesDesk } from './api'
import { useHrMe } from './hr'
import { useRecordVisits } from './nav/modules'
import { initNav } from './nav/navStore'
import { SectionBar, type BarLink } from './SectionBar'

interface Props {
  user: User
  onSignedOut: () => void
  onChanged: (user: User) => void
}

/** Where someone works when they aren't here. */
const work = (user: User): BarLink => (usesDesk(user) ? { to: '/dashboards', label: 'Service desk' } : isSales(user) ? { to: '/crm', label: 'CRM' } : { to: '/portal', label: 'Self-service portal' })

/** The employee portal's bar: someone's own leave, attendance and pay, and for managers their team's. */
export function EmployeeBar({ user, onSignedOut, onChanged }: Props) {
  initNav(user.id)
  useRecordVisits(user)
  const me = useHrMe()
  const links: BarLink[] = [
    { to: '/employee', label: 'Home', end: true },
    // Without an employee record there's nothing of their own to see.
    ...(me?.number
      ? [
          { to: '/employee/leave', label: 'Leave', end: !!me.team },
          { to: '/employee/attendance', label: 'Attendance', end: true },
          { to: '/employee/payslips', label: 'Payslips' },
          { to: '/employee/reviews', label: 'Reviews' },
          { to: '/employee/me', label: 'My details' },
        ]
      : []),
    { to: '/employee/people', label: 'People' },
    ...(me?.team
      ? [
          { to: '/employee/leave/team', label: 'Team leave' },
          { to: '/employee/attendance/team', label: 'Team attendance' },
          { to: '/employee/openings', label: 'Hiring', under: ['/employee/openings', '/employee/candidates', '/employee/interviews'] },
        ]
      : []),
  ]
  return <SectionBar user={user} name="Employee portal" home="/employee" links={links} away={[...(isHr(user) ? [{ to: '/hr', label: 'HR portal' }] : []), work(user)]} onSignedOut={onSignedOut} onChanged={onChanged} />
}

const HR_LINKS: BarLink[] = [
  { to: '/hr', label: 'Home', end: true },
  { to: '/hr/people', label: 'People', under: ['/hr/people', '/hr/corrections'] },
  { to: '/hr/leave/team', label: 'Leave', under: ['/hr/leave'] },
  { to: '/hr/attendance/team', label: 'Attendance', under: ['/hr/attendance'] },
  { to: '/hr/openings', label: 'Hiring', under: ['/hr/openings', '/hr/candidates'] },
  { to: '/hr/reviews/rounds', label: 'Reviews', under: ['/hr/reviews'] },
  { to: '/hr/payroll', label: 'Payroll', under: ['/hr/payroll', '/hr/payslips'] },
  { to: '/hr/tasks', label: 'Joining and leaving', under: ['/hr/tasks', '/hr/checklists'] },
  { to: '/hr/setup', label: 'Setup' },
]

/** The HR portal's bar: HR's work with everyone's records. Their own are in the employee portal. */
export function HrBar({ user, onSignedOut, onChanged }: Props) {
  initNav(user.id)
  useRecordVisits(user)
  return <SectionBar user={user} name="HR portal" home="/hr" links={HR_LINKS} away={[{ to: '/employee', label: 'Employee portal' }, work(user)]} onSignedOut={onSignedOut} onChanged={onChanged} />
}
