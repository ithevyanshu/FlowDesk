import { useEffect, type ComponentType } from 'react'
import { useLocation } from 'react-router'
import {
  BookOpen,
  Upload,
  Building2,
  Contact,
  PhoneOutgoing,
  Handshake,
  Bot,
  MessagesSquare,
  ScrollText,
  Logs,
  MailOpen,
  Workflow,
  Milestone,
  SquareKanban as PipelineIcon,
  BadgeDollarSign,
  Palette,
  CheckSquare,
  FilePlus,
  Banknote,
  Percent,
  ReceiptIndianRupee,
  Target,
  RefreshCw,
  BriefcaseBusiness,
  FileSpreadsheet,
  FolderKanban,
  Home,
  Inbox,
  ListChecks,
  ListTree,
  SquareKanban,
  Table2,
  PlusCircle,
  ShoppingBag,
  AlertTriangle,
  SearchAlert,
  HardDrive,
  Shapes,
  CalendarDays,
  CalendarCog,
  IdCard,
  TreePalm,
  CalendarCheck2,
  CalendarRange,
  Network,
  UserPlus,
  ClipboardPen,
  SlidersHorizontal,
  GitPullRequestArrow,
  LayoutGrid,
  ShieldCheck,
  Timer,
  Hourglass,
  ClockArrowUp,
  Activity,
  CopyPlus,
  PackageCheck,
  Tags,
  UserCheck,
  Users,
  UsersRound,
  type LucideProps,
  Cable,
} from 'lucide-react'
import { can, canImport, isHr, isSales, isStaff, seesCustomers, type User } from '../api'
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
  const admin = user.roles.includes('admin')
  const add = (name: string, items: (Module | false)[]) => {
    const shown = items.filter((m): m is Module => !!m)
    if (shown.length) groups.push({ name, items: shown })
  }
  const sales = isSales(user)
  const customers = () =>
    add('Customers', [
      can(user, 'deals', 'read') && { path: '/pipeline', label: 'Pipeline', icon: PipelineIcon },
      can(user, 'deals', 'read') && { path: '/deals', label: 'Deals', icon: BadgeDollarSign },
      seesCustomers(user) && { path: '/follow-ups', label: 'Follow-ups', icon: PhoneOutgoing },
      can(user, 'companies', 'read') && { path: '/companies', label: 'Companies', icon: Handshake },
      can(user, 'contacts', 'read') && { path: '/contacts', label: 'Contacts', icon: Contact },
    ])
  const newCustomers = [
    can(user, 'deals', 'create') && { path: '/deals/new', label: 'New deal', icon: BadgeDollarSign },
    can(user, 'companies', 'create') && { path: '/companies/new', label: 'New company', icon: Handshake },
    can(user, 'contacts', 'create') && { path: '/contacts/new', label: 'New contact', icon: Contact },
  ]
  if (sales) {
    // Tickets only as anyone raises them, in the portal, for those who also have the Requester role.
    add('Sales', [{ path: '/', label: 'Home', icon: Home }, (incidents || requests) && { path: '/portal', label: 'Self-service portal', icon: LayoutGrid }])
    customers()
    add('Create', newCustomers)
  } else if (!staff) {
    add('Self-service', [
      { path: '/', label: 'Home', icon: Home },
      { path: '/tickets?requester=me', label: 'My tickets', icon: Inbox },
      can(user, 'incidents', 'create') && { path: '/incidents/new', label: 'Report an incident', icon: PlusCircle },
      can(user, 'requests', 'create') && { path: '/requests/new', label: 'Request something', icon: FilePlus },
    ])
    if (user.roles.includes('approver')) add('Approvals', [{ path: '/approvals', label: 'Waiting for my approval', icon: CheckSquare }])
    if (can(user, 'knowledge', 'read')) add('Knowledge', [{ path: '/kb', label: 'Knowledge base', icon: BookOpen }])
  } else {
    add('Service desk', [
      { path: '/', label: 'Dashboard', icon: Home },
      incidents && { path: '/incidents', label: 'Incidents', icon: AlertTriangle },
      requests && { path: '/requests', label: 'Service requests', icon: ShoppingBag },
      can(user, 'subtasks', 'read') && { path: '/subtasks', label: 'Subtasks', icon: ListTree },
      can(user, 'problems', 'read') && { path: '/problems', label: 'Problems', icon: SearchAlert },
      can(user, 'changes', 'read') && { path: '/changes', label: 'Changes', icon: GitPullRequestArrow },
      can(user, 'changes', 'read') && { path: '/changes/calendar', label: 'Change calendar', icon: CalendarDays },
      can(user, 'assets', 'read') && { path: '/assets', label: 'Assets', icon: HardDrive },
      { path: '/board', label: 'Task board', icon: SquareKanban },
      { path: '/time', label: 'Time report', icon: ClockArrowUp },
      can(user, 'services', 'read') && { path: '/status', label: 'Service status', icon: Activity },
      { path: '/portal', label: 'Self-service portal', icon: LayoutGrid },
    ])
    customers()
    add('My work', [
      { path: '/tickets?assignee=me', label: 'Assigned to me', icon: UserCheck },
      { path: '/tickets?group=mine', label: "My groups' queue", icon: UsersRound },
      { path: '/tickets?group=mine&assignee=none', label: 'Unassigned in my groups', icon: FolderKanban },
      { path: '/tickets?status=', label: 'All tickets', icon: ListChecks },
      (user.roles.includes('approver') || can(user, 'changes', 'read')) && { path: '/approvals', label: 'Waiting for my approval', icon: CheckSquare },
    ])
    add('Create', [
      can(user, 'incidents', 'create') && { path: '/incidents/new', label: 'New incident', icon: PlusCircle },
      can(user, 'requests', 'create') && { path: '/requests/new', label: 'New request', icon: FilePlus },
      can(user, 'problems', 'create') && { path: '/problems/new', label: 'New problem', icon: SearchAlert },
      can(user, 'changes', 'create') && { path: '/changes/new', label: 'New change', icon: GitPullRequestArrow },
      can(user, 'assets', 'create') && { path: '/assets/new', label: 'New asset', icon: HardDrive },
      ...newCustomers,
      can(user, 'knowledge', 'create') && { path: '/kb/new', label: 'New article', icon: FilePlus },
    ])
    add('Knowledge', [can(user, 'knowledge', 'read') && { path: '/kb', label: 'Knowledge base', icon: BookOpen }])
  }
  const hr = isHr(user)
  add('People', [
    !!user.hrEnabled && { path: '/people', label: 'Directory', icon: IdCard },
    !!user.hrEnabled && { path: '/people/chart', label: 'Organisation chart', icon: Network },
    !!user.hrEnabled && { path: '/people/me', label: 'My details', icon: UserCheck },
    !!user.hrEnabled && { path: '/people/leave', label: 'My leave', icon: TreePalm },
    !!user.hrEnabled && { path: '/people/leave/team', label: 'Leave requests', icon: CalendarCheck2 },
    !!user.hrEnabled && { path: '/people/attendance', label: 'My attendance', icon: Timer },
    !!user.hrEnabled && { path: '/people/payslips', label: 'My payslips', icon: ReceiptIndianRupee },
    !!user.hrEnabled && { path: '/people/reviews', label: 'Reviews', icon: Target },
    !!user.hrEnabled && { path: '/people/openings', label: 'Openings', icon: BriefcaseBusiness },
    !!user.hrEnabled && { path: '/people/interviews', label: 'My interviews', icon: MessagesSquare },
    !!user.hrEnabled && { path: '/people/tasks', label: 'Joining and leaving tasks', icon: CheckSquare },
    can(user, 'users', 'read') && { path: '/users', label: 'Users', icon: Users },
    can(user, 'groups', 'read') && { path: '/groups', label: 'Groups', icon: UsersRound },
  ])
  add('HR', [
    hr && { path: '/people/new', label: 'Add employee', icon: UserPlus },
    hr && { path: '/people/import', label: 'Import employees', icon: Upload },
    hr && { path: '/people/corrections', label: 'Corrections', icon: ClipboardPen },
    hr && { path: '/people/leave/setup', label: 'Leave setup', icon: CalendarRange },
    hr && { path: '/people/attendance/setup', label: 'Attendance setup', icon: CalendarCog },
    hr && { path: '/people/payroll', label: 'Payroll', icon: Banknote },
    hr && { path: '/people/payroll/setup', label: 'Payroll setup', icon: Percent },
    hr && { path: '/people/payroll/inputs', label: 'Payroll file', icon: FileSpreadsheet },
    hr && { path: '/people/reviews/rounds', label: 'Review rounds', icon: RefreshCw },
    hr && { path: '/people/checklists', label: 'Checklists', icon: ListChecks },
    hr && { path: '/people/setup', label: 'HR setup', icon: SlidersHorizontal },
  ])
  add('Service setup', [
    (staff || can(user, 'categories', 'write')) && { path: '/categories', label: 'Categories and routing', icon: Tags },
    can(user, 'catalog', 'write') && { path: '/catalog', label: 'Service catalog', icon: ShoppingBag },
    admin && can(user, 'changes', 'read') && { path: '/changes/setup', label: 'Change setup', icon: CalendarCog },
    can(user, 'services', 'write') && { path: '/status/services', label: 'Services on the status page', icon: Activity },
    admin && can(user, 'assets', 'read') && { path: '/asset-classes', label: 'Asset classes', icon: Shapes },
    admin && can(user, 'deals', 'read') && { path: '/deal-stages', label: 'Deal stages', icon: Milestone },
    can(user, 'slas', 'read') && { path: '/slas', label: 'SLA definitions', icon: Timer },
    can(user, 'slas', 'read') && { path: '/ticket-slas', label: 'Ticket SLAs', icon: Hourglass },
  ])
  add('AI', [
    admin && { path: '/agents', label: 'AI agents', icon: Bot },
    admin && { path: '/agentdesk', label: 'AgentDesk', icon: MessagesSquare },
    admin && { path: '/topics', label: 'Topics', icon: Workflow },
    admin && { path: '/agent-sessions', label: 'Agent sessions', icon: ScrollText },
  ])
  add('Platform', [
    admin && { path: '/organisation', label: 'Workspace', icon: Building2 },
    admin && { path: '/support-mailbox', label: 'Support mailbox', icon: MailOpen },
    admin && { path: '/branding', label: 'Branding', icon: Palette },
    admin && { path: '/acl', label: 'Access control', icon: ShieldCheck },
    admin && { path: '/tables', label: 'Tables and fields', icon: Table2 },
    admin && { path: '/system-logs', label: 'System logs', icon: Logs },
  ])
  add('Move data', [
    canImport(user) && { path: '/import', label: 'Import data', icon: Upload },
    admin && { path: '/config-sets', label: 'Config sets', icon: PackageCheck },
    admin && { path: '/cloning', label: 'Cloning', icon: CopyPlus },
    admin && { path: '/connections', label: 'Connections', icon: Cable },
  ])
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
  const problem = pathname.match(/^\/problems\/(PRB\d+)$/i)
  if (problem) return { path: pathname, label: problem[1].toUpperCase(), meta: 'Problem' }
  const change = pathname.match(/^\/changes\/(CHG\d+)$/i)
  if (change) return { path: pathname, label: change[1].toUpperCase(), meta: 'Change' }
  const asset = pathname.match(/^\/assets\/([^/]+)$/i)
  if (asset) return { path: pathname, label: decodeURIComponent(asset[1]), meta: 'Asset' }
  const company = pathname.match(/^\/companies\/(ACC\d+)$/i)
  if (company) return { path: pathname, label: company[1].toUpperCase(), meta: 'Company' }
  const deal = pathname.match(/^\/deals\/(OPP\d+)$/i)
  if (deal) return { path: pathname, label: deal[1].toUpperCase(), meta: 'Deal' }
  const employee = pathname.match(/^\/people\/(EMP\d+)$/i)
  if (employee) return { path: pathname, label: employee[1].toUpperCase(), meta: 'Employee' }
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
