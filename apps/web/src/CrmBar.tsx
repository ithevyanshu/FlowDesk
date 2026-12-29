import { can, isStaff, type User } from './api'
import { GlobalSearch } from './GlobalSearch'
import { crmLinks, useRecordVisits } from './nav/modules'
import { initNav } from './nav/navStore'
import { SectionBar } from './SectionBar'

/** The CRM workspace's bar: customers and deals, without the service desk's menus. */
export function CrmBar({ user, onSignedOut, onChanged }: { user: User; onSignedOut: () => void; onChanged: (user: User) => void }) {
  initNav(user.id)
  useRecordVisits(user)
  const away = isStaff(user) ? [{ to: '/', label: 'Service desk' }] : can(user, 'incidents', 'read') || can(user, 'requests', 'read') ? [{ to: '/portal', label: 'Self-service portal' }] : []
  const links = [...crmLinks(user), ...(user.hrEnabled && !isStaff(user) ? [{ to: '/people', label: 'People' }] : [])]
  return (
    <SectionBar user={user} name="CRM" home="/crm" links={links} away={away} onSignedOut={onSignedOut} onChanged={onChanged}>
      <GlobalSearch />
    </SectionBar>
  )
}
