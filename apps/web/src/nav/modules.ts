import { useEffect, type ComponentType } from 'react'
import { useLocation } from 'react-router'
import {
  BellRing,
  BookOpen,
  ChartColumn,
  Upload,
  Building2,
  Contact,
  Handshake,
  PhoneOutgoing,
  Bot,
  MessagesSquare,
  ScrollText,
  Logs,
  MailOpen,
  Webhook,
  ArrowLeftRight,
  Workflow,
  Milestone,
  BadgeDollarSign,
  Palette,
  CheckSquare,
  FilePlus,
  FolderKanban,
  Home,
  Inbox,
  ListChecks,
  ListPlus,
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
  Banknote,
  Calculator,
  Clock,
  House,
  Network,
  FileText,
  ReceiptText,
  Settings2,
  Star,
  TreePalm,
  UserPen,
  UserPlus,
  UserSearch,
} from 'lucide-react'
import { can, canImport, isHr, isStaff, readsTickets, seesApprovals, seesCustomers, setsUp, usesDesk, type User } from '../api'
import { currentAddress, deskAddress } from './addresses'
import { recordVisit, type Entry } from './navStore'

export interface Module extends Entry {
  icon: ComponentType<LucideProps>
}
interface ModuleGroup {
  name: string
  items: Module[]
}

/** The CRM workspace's own pages, in its bar. */
export const crmLinks = (user: User) => [
  { to: '/crm', label: 'Home', end: true },
  ...(can(user, 'deals', 'read')
    ? [
        { to: '/crm/pipeline', label: 'Pipeline' },
        { to: '/crm/deals', label: 'Deals' },
      ]
    : []),
  ...(can(user, 'quotes', 'read') ? [{ to: '/crm/quotes', label: 'Quotes' }] : []),
  ...(can(user, 'invoices', 'read') ? [{ to: '/crm/invoices', label: 'Invoices' }] : []),
  { to: '/crm/follow-ups', label: 'Follow-ups' },
  { to: '/crm/requests', label: 'Customer requests' },
  ...(can(user, 'companies', 'read') ? [{ to: '/crm/companies', label: 'Companies' }] : []),
  ...(can(user, 'contacts', 'read') ? [{ to: '/crm/contacts', label: 'Contacts' }] : []),
]

/** The HR portal's pages that are for everyone with an employee record, or a team. */
export const HR_PAGES = [
  { to: '/hr/people', label: 'Directory' },
  { to: '/hr/people/chart', label: 'Organisation chart' },
  { to: '/hr/me', label: 'My details' },
  { to: '/hr/leave', label: 'My leave' },
  { to: '/hr/leave/team', label: 'Leave requests' },
  { to: '/hr/attendance', label: 'My attendance' },
  { to: '/hr/attendance/team', label: 'Team attendance' },
  { to: '/hr/payslips', label: 'My payslips' },
  { to: '/hr/reviews', label: 'Reviews' },
  { to: '/hr/openings', label: 'Openings' },
  { to: '/hr/interviews', label: 'My interviews' },
  { to: '/hr/tasks', label: 'Joining and leaving tasks' },
]
/** What only HR works with, by what it's about. */
export const HR_WORK = [
  {
    name: 'Employees',
    pages: [
      { to: '/hr/people/new', label: 'Add employee' },
      { to: '/hr/people/import', label: 'Import employees' },
      { to: '/hr/corrections', label: 'Corrections' },
      { to: '/hr/checklists', label: 'Checklists' },
    ],
  },
  {
    name: 'Leave and attendance',
    pages: [
      { to: '/hr/leave/report', label: 'Leave report' },
      { to: '/hr/leave/setup', label: 'Leave setup' },
      { to: '/hr/attendance/setup', label: 'Attendance setup' },
    ],
  },
  {
    name: 'Pay',
    pages: [
      { to: '/hr/payroll', label: 'Payroll' },
      { to: '/hr/payroll/inputs', label: 'Payroll file' },
      { to: '/hr/payroll/setup', label: 'Payroll setup' },
    ],
  },
  {
    name: 'Reviews and settings',
    pages: [
      { to: '/hr/reviews/rounds', label: 'Review rounds' },
      { to: '/hr/setup', label: 'HR setup' },
    ],
  },
]
const hrPages = (user: User) => (user.hrEnabled ? [...HR_PAGES, ...(isHr(user) ? HR_WORK.flatMap((g) => g.pages) : [])] : [])
const HR_ICONS: Record<string, Module['icon']> = {
  '/hr/people/chart': Network,
  '/hr/me': IdCard,
  '/hr/leave': TreePalm,
  '/hr/leave/team': CalendarDays,
  '/hr/attendance': Clock,
  '/hr/attendance/team': ClockArrowUp,
  '/hr/payslips': ReceiptText,
  '/hr/reviews': Star,
  '/hr/openings': UserSearch,
  '/hr/interviews': MessagesSquare,
  '/hr/tasks': ListChecks,
  '/hr/people/new': UserPlus,
  '/hr/people/import': Upload,
  '/hr/corrections': UserPen,
  '/hr/checklists': ListTree,
  '/hr/leave/report': ScrollText,
  '/hr/leave/setup': CalendarCog,
  '/hr/attendance/setup': Timer,
  '/hr/payroll': Banknote,
  '/hr/payroll/inputs': FilePlus,
  '/hr/payroll/setup': Calculator,
  '/hr/reviews/rounds': Workflow,
  '/hr/setup': Settings2,
}
/** One of HR's pages, as the desk has it. */
const hrModule = ({ to, label }: { to: string; label: string }): Module => ({ path: deskAddress(to), label, icon: HR_ICONS[to] ?? Users })
/** Their own needs an employee record, others' a team to lead or HR's role. */
const OWN_HR = new Set(['/hr/me', '/hr/leave', '/hr/attendance', '/hr/payslips', '/hr/interviews'])
const TEAM_HR = new Set(['/hr/attendance/team', '/hr/openings'])
const hrModules = (user: User) =>
  HR_PAGES.filter((p) => (OWN_HR.has(p.to) ? user.hrRecord : TEAM_HR.has(p.to) ? user.hrTeam : p.to === '/hr/reviews' ? user.hrRecord || isHr(user) : true)).map((p) =>
    hrModule(p.to === '/hr/leave/team' && !user.hrTeam ? { ...p, label: 'Leave calendar' } : p),
  )

/** HR's pages for someone without the desk, by the portal each is in for them. */
const portalPages = (user: User) => {
  const pages = hrPages(user).map((p) => ({ ...p, to: currentAddress(p.to, false, isHr(user)) }))
  const of = (home: string, name: string) => ({ name, pages: [{ to: home, label: `${name} home` }, ...pages.filter((p) => p.to.startsWith(`${home}/`))] })
  return isHr(user) ? [of('/employee', 'Employee portal'), of('/hr', 'HR portal')] : [of('/employee', 'Employee portal')]
}

/** Every page a topic in the menu can lead to, by the menu section or portal it's in. */
export const pagesFor = (user: User) =>
  [
    ...modulesFor(user).filter((g) => g.name !== 'HR' && g.name !== 'HR work').map((g) => ({ name: g.name, pages: g.items.map((m) => ({ to: m.path, label: m.label })) })),
    // Only what the desk doesn't have itself.
    { name: 'CRM workspace', pages: seesCustomers(user) ? crmLinks(user).filter((l) => l.to !== '/crm' && deskAddress(l.to) === l.to) : [] },
    // All of HR's, for menu topics too: the admin making one may have no record of their own.
    ...(!user.hrEnabled
      ? []
      : usesDesk(user)
        ? [{ name: 'HR', pages: [{ to: '/people/home', label: 'HR home' }, ...hrPages(user).map((p) => ({ ...p, to: deskAddress(p.to) })), { to: '/employee', label: 'Employee portal' }, ...(isHr(user) || user.roles.includes('admin') ? [{ to: '/hr', label: 'HR portal' }] : [])] }]
        : portalPages(user)),
  ].filter((g) => g.pages.length)

/** Every page this user can open, grouped the way the desk works. Access rules decide what shows. */
export function modulesFor(user: User): ModuleGroup[] {
  const staff = usesDesk(user)
  // Tickets are given to agents, managers and admins only.
  const works = isStaff(user)
  const groups: ModuleGroup[] = []
  const incidents = can(user, 'incidents', 'read')
  const requests = can(user, 'requests', 'read')
  const admin = user.roles.includes('admin')
  const add = (name: string, items: (Module | false)[]) => {
    const shown = items.filter((m): m is Module => !!m)
    if (shown.length) groups.push({ name, items: shown })
  }
  const newCustomers = [
    can(user, 'deals', 'create') && { path: '/deals/new', label: 'New deal', icon: BadgeDollarSign },
    can(user, 'companies', 'create') && { path: '/companies/new', label: 'New company', icon: Handshake },
    can(user, 'contacts', 'create') && { path: '/contacts/new', label: 'New contact', icon: Contact },
  ]
  if (!staff) {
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
      { path: '/dashboards', label: 'Dashboards', icon: Home },
      incidents && { path: '/incidents', label: 'Incidents', icon: AlertTriangle },
      requests && { path: '/requests', label: 'Service requests', icon: ShoppingBag },
      can(user, 'subtasks', 'read') && { path: '/subtasks', label: 'Subtasks', icon: ListTree },
      can(user, 'problems', 'read') && { path: '/problems', label: 'Problems', icon: SearchAlert },
      can(user, 'changes', 'read') && { path: '/changes', label: 'Changes', icon: GitPullRequestArrow },
      can(user, 'changes', 'read') && { path: '/changes/calendar', label: 'Change calendar', icon: CalendarDays },
      can(user, 'assets', 'read') && { path: '/assets', label: 'Assets', icon: HardDrive },
      works && { path: '/board', label: 'Task board', icon: SquareKanban },
      { path: '/reports', label: 'Reports', icon: ChartColumn },
      works && { path: '/time', label: 'Time report', icon: ClockArrowUp },
      can(user, 'services', 'read') && { path: '/status', label: 'Service status', icon: Activity },
      (works || can(user, 'incidents', 'create') || can(user, 'requests', 'create')) && { path: '/portal', label: 'Self-service portal', icon: LayoutGrid },
    ])
    add('Customers', [
      can(user, 'deals', 'read') && { path: '/pipeline', label: 'Pipeline', icon: SquareKanban },
      can(user, 'deals', 'read') && { path: '/deals', label: 'Deals', icon: BadgeDollarSign },
      can(user, 'quotes', 'read') && { path: '/quotes', label: 'Quotes', icon: FileText },
      can(user, 'invoices', 'read') && { path: '/invoices', label: 'Invoices', icon: ReceiptText },
      seesCustomers(user) && { path: '/follow-ups', label: 'Follow-ups', icon: PhoneOutgoing },
      can(user, 'companies', 'read') && { path: '/companies', label: 'Companies', icon: Building2 },
      can(user, 'contacts', 'read') && { path: '/contacts', label: 'Contacts', icon: Contact },
      seesCustomers(user) && { path: '/crm', label: 'CRM workspace', icon: Handshake },
    ])
    add('My work', [
      works && { path: '/tickets?assignee=me', label: 'Assigned to me', icon: UserCheck },
      works && { path: '/tickets?group=mine', label: "My groups' queue", icon: UsersRound },
      works && { path: '/tickets?group=mine&assignee=none', label: 'Unassigned in my groups', icon: FolderKanban },
      (incidents || requests) && { path: '/tickets?status=', label: 'All tickets', icon: ListChecks },
      seesApprovals(user) && { path: '/approvals', label: 'Waiting for my approval', icon: CheckSquare },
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
  if (staff && user.hrEnabled) {
    add('HR', [{ path: '/people/home', label: 'HR home', icon: House }, ...hrModules(user), { path: '/employee', label: 'Employee portal', icon: LayoutGrid }, isHr(user) && { path: '/hr', label: 'HR portal', icon: LayoutGrid }])
    if (isHr(user)) add('HR work', HR_WORK.flatMap((g) => g.pages).map(hrModule))
  }
  add('People', [
    can(user, 'users', 'read') && { path: '/users', label: 'Users', icon: Users },
    can(user, 'groups', 'read') && { path: '/groups', label: 'Groups', icon: UsersRound },
  ])
  add('Service setup', [
    (readsTickets(user) || can(user, 'categories', 'write')) && { path: '/categories', label: 'Categories and routing', icon: Tags },
    can(user, 'catalog', 'write') && { path: '/catalog', label: 'Service catalog', icon: ShoppingBag },
    setsUp(user, 'changes') && { path: '/changes/setup', label: 'Change setup', icon: CalendarCog },
    can(user, 'services', 'write') && { path: '/status/services', label: 'Services on the status page', icon: Activity },
    setsUp(user, 'assets') && { path: '/asset-classes', label: 'Asset classes', icon: Shapes },
    setsUp(user, 'deals') && { path: '/deal-stages', label: 'Deal stages', icon: Milestone },
    admin && can(user, 'invoices', 'read') && { path: '/billing-settings', label: 'Billing settings', icon: ReceiptText },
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
    admin && { path: '/notification-rules', label: 'Automation rules', icon: BellRing },
    admin && { path: '/webhooks', label: 'Webhooks', icon: Webhook },
    admin && { path: '/rest-requests', label: 'REST requests', icon: ArrowLeftRight },
    admin && { path: '/menu', label: 'Menu sections', icon: ListPlus },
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
  const crm = seesCustomers(user) && crmLinks(user).find((l) => l.to === pathname)
  if (crm) return { path, label: crm.to === '/crm' ? 'CRM workspace' : crm.label }
  const hr = hrPages(user).find((l) => deskAddress(l.to) === pathname)
  if (hr) return { path, label: hr.label }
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
    const pathname = deskAddress(location.pathname)
    const entry = describe(pathname + location.search, pathname, user)
    if (entry) recordVisit(entry)
  }, [location.pathname, location.search, user])
}
