import { useEffect, type ComponentType } from 'react'
import { useLocation } from 'react-router'
import {
  BookOpen,
  CheckSquare,
  FilePlus,
  FolderKanban,
  Home,
  Inbox,
  ListChecks,
  PlusCircle,
  ShoppingBag,
  UserCheck,
  Users,
  UsersRound,
  type LucideProps,
} from 'lucide-react'
import { isStaff, type User } from '../api'
import { recordVisit, type Entry } from './navStore'

export interface Module extends Entry {
  icon: ComponentType<LucideProps>
}
interface ModuleGroup {
  name: string
  items: Module[]
}

/** Every page this user can open, grouped the way the desk works. */
export function modulesFor(user: User): ModuleGroup[] {
  const staff = isStaff(user)
  const admin = user.roles.includes('admin')
  const groups: ModuleGroup[] = []
  groups.push({
    name: staff ? 'Service desk' : 'Self-service',
    items: staff
      ? [
          { path: '/', label: 'Dashboard', icon: Home },
          { path: '/tickets', label: 'Open tickets', icon: Inbox },
          { path: '/tickets?assignee=me', label: 'Assigned to me', icon: UserCheck },
          { path: '/tickets?group=mine', label: "My groups' queue", icon: UsersRound },
          { path: '/tickets?group=mine&assignee=none', label: 'Unassigned in my groups', icon: FolderKanban },
          { path: '/tickets?status=', label: 'All tickets', icon: ListChecks },
          { path: '/tickets/new', label: 'New ticket', icon: PlusCircle },
        ]
      : [
          { path: '/', label: 'Home', icon: Home },
          { path: '/tickets', label: 'My open tickets', icon: Inbox },
          { path: '/tickets?status=', label: 'All my tickets', icon: ListChecks },
          { path: '/tickets/new', label: 'Raise a ticket', icon: PlusCircle },
        ],
  })
  if (user.roles.includes('approver')) groups.push({ name: 'Approvals', items: [{ path: '/approvals', label: 'Waiting for my approval', icon: CheckSquare }] })
  groups.push({
    name: 'Knowledge',
    items: [{ path: '/kb', label: 'Knowledge base', icon: BookOpen }, ...(staff ? [{ path: '/kb/new', label: 'New article', icon: FilePlus }] : [])],
  })
  if (admin)
    groups.push({
      name: 'Administration',
      items: [
        { path: '/users', label: 'Users', icon: Users },
        { path: '/routing', label: 'Groups and routing', icon: UsersRound },
        { path: '/catalog', label: 'Service catalog', icon: ShoppingBag },
      ],
    })
  return groups
}

/** What a path is called in History: a module's name, a ticket's number or an article's title. */
function describe(path: string, pathname: string, user: User): Entry | null {
  const modules = modulesFor(user).flatMap((g) => g.items)
  const exact = modules.find((m) => m.path === path) ?? modules.find((m) => m.path === pathname)
  if (exact) return { path, label: exact.label }
  const ticket = pathname.match(/^\/tickets\/((?:INC|REQ)\d+)$/i)
  if (ticket) return { path: pathname, label: ticket[1].toUpperCase(), meta: 'Ticket' }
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
