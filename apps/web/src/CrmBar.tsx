import { can, type User, usesDesk } from './api'
import { GlobalSearch } from './GlobalSearch'
import { crmLinks, useRecordVisits } from './nav/modules'
import { initNav } from './nav/navStore'
import { SectionBar } from './SectionBar'

/** The CRM workspace's bar: customers and deals, without the service desk's menus. */
export function CrmBar({ user, onSignedOut, onChanged }: { user: User; onSignedOut: () => void; onChanged: (user: User) => void }) {
  initNav(user.id)
  useRecordVisits(user)
  const desk = usesDesk(user) ? [{ to: '/dashboards', label: 'Service desk' }] : can(user, 'incidents', 'read') || can(user, 'requests', 'read') ? [{ to: '/portal', label: 'Self-service portal' }] : []
  return (
    <SectionBar user={user} name="CRM" home="/crm" links={crmLinks(user)} away={user.hrEnabled ? [...desk, { to: '/employee', label: 'Employee portal' }] : desk} onSignedOut={onSignedOut} onChanged={onChanged}>
      <GlobalSearch />
    </SectionBar>
  )
}
