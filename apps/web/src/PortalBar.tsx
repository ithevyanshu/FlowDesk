import { can, isCustomer, isHr, isSales, type User, usesDesk } from './api'
import { SectionBar } from './SectionBar'

/**
 * The self-service portal's own bar: a few plain destinations for people who raise
 * tickets, not the desk's module menus. Staff who open the portal get a way back, and so do
 * customers, to their account.
 */
export function PortalBar({ user, onSignedOut, onChanged }: { user: User; onSignedOut: () => void; onChanged: (user: User) => void }) {
  const links = [
    { to: '/portal', label: 'Home', end: true },
    ...(can(user, 'incidents', 'create') ? [{ to: '/portal/report', label: 'Report an incident' }] : []),
    ...(can(user, 'requests', 'create') ? [{ to: '/portal/request', label: 'Request something' }] : []),
    { to: '/portal/tickets', label: isCustomer(user) ? 'Tickets' : 'My tickets' },
    ...(can(user, 'services', 'read') ? [{ to: '/portal/status', label: 'Service status' }] : []),
    ...(can(user, 'knowledge', 'read') ? [{ to: '/portal/kb', label: 'Help articles' }] : []),
    ...(user.hrEnabled ? [{ to: '/employee', label: 'Employee portal' }] : []),
    ...(user.roles.includes('approver') ? [{ to: '/portal/approvals', label: 'Approvals' }] : []),
  ]
  const away = isCustomer(user) ? [{ to: '/customer', label: 'Your account' }] : usesDesk(user) ? [{ to: '/dashboards', label: 'Back to the desk' }] : isSales(user) ? [{ to: '/crm', label: 'CRM' }] : isHr(user) ? [{ to: '/hr', label: 'HR portal' }] : []
  return <SectionBar user={user} name={isCustomer(user) ? 'Support' : 'Portal'} home="/portal" links={links} away={away} onSignedOut={onSignedOut} onChanged={onChanged} />
}

/** What the workspace looks after a customer with, apart from their tickets. */
export function CustomerBar({ user, onSignedOut, onChanged }: { user: User; onSignedOut: () => void; onChanged: (user: User) => void }) {
  const links = [
    { to: '/customer', label: 'Home', end: true },
    { to: '/customer/company', label: 'Your details' },
    { to: '/customer/meetings', label: 'Meetings and calls' },
    { to: '/customer/requests', label: 'Requests' },
  ]
  return <SectionBar user={user} name="Customer portal" home="/customer" links={links} away={[{ to: '/portal', label: 'Support and tickets' }]} onSignedOut={onSignedOut} onChanged={onChanged} />
}
