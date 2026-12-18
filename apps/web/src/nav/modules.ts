import { useEffect, type ComponentType } from 'react'
import { useLocation } from 'react-router'
import {
  BookOpen,
  Upload,
  Building2,
  Bot,
  MessagesSquare,
  Workflow,
  Palette,
  CheckSquare,
  FilePlus,
  FolderKanban,
  Home,
  Inbox,
  ListChecks,
  ListTree,
  Table2,
  PlusCircle,
  ShoppingBag,
  AlertTriangle,
  LayoutGrid,
  ShieldCheck,
  Timer,
  Hourglass,
  ScrollText,
  Logs,
  CopyPlus,
  PackageCheck,
  Tags,
  UserCheck,
  Users,
  UsersRound,
  type LucideProps,
} from 'lucide-react'
import { can, canImport, isStaff, type User } from '../api'
import { recordVisit, type Entry } from './navStore'

export interface Module extends Entry {
  icon: ComponentType<LucideProps>
}
interface ModuleGroup {
  name: string
  items: Module[]
}

/** Every page this user can open, grouped the way the desk works. Access rules decide what shows. */
export function modulesFor(user: User): ModuleGroup[] {
  const staff = isStaff(user)
  const groups: ModuleGroup[] = []
  const incidents = can(user, 'incidents', 'read')
  const requests = can(user, 'requests', 'read')
  groups.push({
    name: staff ? 'Service desk' : 'Self-service',
    items: staff
      ? [
          { path: '/', label: 'Dashboard', icon: Home },
          ...(incidents ? [{ path: '/incidents', label: 'Incidents', icon: AlertTriangle }] : []),
          ...(requests ? [{ path: '/requests', label: 'Service requests', icon: ShoppingBag }] : []),
          { path: '/tickets?assignee=me', label: 'Assigned to me', icon: UserCheck },
          { path: '/tickets?group=mine', label: "My groups' queue", icon: UsersRound },
          { path: '/tickets?group=mine&assignee=none', label: 'Unassigned in my groups', icon: FolderKanban },
          { path: '/tickets?status=', label: 'All tickets', icon: ListChecks },
          ...(can(user, 'subtasks', 'read') ? [{ path: '/subtasks', label: 'Subtasks', icon: ListTree }] : []),
          ...(can(user, 'incidents', 'create') ? [{ path: '/incidents/new', label: 'New incident', icon: PlusCircle }] : []),
          ...(can(user, 'requests', 'create') ? [{ path: '/requests/new', label: 'New request', icon: FilePlus }] : []),
          { path: '/portal', label: 'Self-service portal', icon: LayoutGrid },
        ]
      : [
          { path: '/', label: 'Home', icon: Home },
          { path: '/tickets?requester=me', label: 'My tickets', icon: Inbox },
          ...(can(user, 'incidents', 'create') ? [{ path: '/incidents/new', label: 'Report an incident', icon: PlusCircle }] : []),
          ...(can(user, 'requests', 'create') ? [{ path: '/requests/new', label: 'Request something', icon: FilePlus }] : []),
        ],
  })
  if (user.roles.includes('approver')) groups.push({ name: 'Approvals', items: [{ path: '/approvals', label: 'Waiting for my approval', icon: CheckSquare }] })
  if (can(user, 'knowledge', 'read'))
    groups.push({
      name: 'Knowledge',
      items: [
        { path: '/kb', label: 'Knowledge base', icon: BookOpen },
        ...(can(user, 'knowledge', 'create') ? [{ path: '/kb/new', label: 'New article', icon: FilePlus }] : []),
      ],
    })
  const admin: Module[] = [
    ...(can(user, 'users', 'read') ? [{ path: '/users', label: 'Users', icon: Users }] : []),
    ...(can(user, 'groups', 'read') ? [{ path: '/groups', label: 'Groups', icon: UsersRound }] : []),
    ...(staff || can(user, 'categories', 'write') ? [{ path: '/categories', label: 'Categories and routing', icon: Tags }] : []),
    ...(can(user, 'catalog', 'write') ? [{ path: '/catalog', label: 'Service catalog', icon: ShoppingBag }] : []),
    ...(can(user, 'slas', 'read') ? [{ path: '/slas', label: 'SLA definitions', icon: Timer }] : []),
    ...(can(user, 'slas', 'read') ? [{ path: '/ticket-slas', label: 'Ticket SLAs', icon: Hourglass }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/organisation', label: 'Workspace', icon: Building2 }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/branding', label: 'Branding', icon: Palette }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/agents', label: 'AI agents', icon: Bot }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/agentdesk', label: 'AgentDesk', icon: MessagesSquare }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/topics', label: 'Topics', icon: Workflow }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/agent-sessions', label: 'Agent sessions', icon: ScrollText }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/acl', label: 'Access control', icon: ShieldCheck }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/tables', label: 'Tables and fields', icon: Table2 }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/system-logs', label: 'System logs', icon: Logs }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/config-sets', label: 'Config sets', icon: PackageCheck }] : []),
    ...(user.roles.includes('admin') ? [{ path: '/cloning', label: 'Cloning', icon: CopyPlus }] : []),
    ...(canImport(user) ? [{ path: '/import', label: 'Import data', icon: Upload }] : []),
  ]
  if (admin.length) groups.push({ name: 'Administration', items: admin })
  return groups
}

/** What a path is called in History: a module's name, a ticket's number or an article's title. */
function describe(path: string, pathname: string, user: User): Entry | null {
  const modules = modulesFor(user).flatMap((g) => g.items)
  const exact = modules.find((m) => m.path === path) ?? modules.find((m) => m.path === pathname)
  if (exact) return { path, label: exact.label }
  const ticket = pathname.match(/^\/tickets\/((?:INC|REQ)\d+)$/i)
  if (ticket) return { path: pathname, label: ticket[1].toUpperCase(), meta: 'Ticket' }
  const subtask = pathname.match(/^\/subtasks\/(TASK\d+)$/i)
  if (subtask) return { path: pathname, label: subtask[1].toUpperCase(), meta: 'Subtask' }
  const article = pathname.match(/^\/kb\/([^/]+)$/)
  if (article) {
    const words = decodeURIComponent(article[1]).replace(/-/g, ' ')
    return { path: pathname, label: words.charAt(0).toUpperCase() + words.slice(1), meta: 'Article' }
  }
  return null
}

/** Records each page visit in History. Pages that know their title (tickets) name the entry better once loaded. */
export function useRecordVisits(user: User) {
  const location = useLocation()
  useEffect(() => {
    const entry = describe(location.pathname + location.search, location.pathname, user)
    if (entry) recordVisit(entry)
  }, [location.pathname, location.search, user])
}
