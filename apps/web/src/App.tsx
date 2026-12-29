import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router'
import { api, ApiError, can, canImport, isCustomer, isHr, isSales, isStaff, seesCustomers, type User } from './api'
import { Logo } from './Logo'
import SignInScene from './SignInScene'
import { TopBar } from './TopBar'
import { CustomerBar, PortalBar } from './PortalBar'
import { CrmBar } from './CrmBar'
import { HrBar } from './HrBar'
import CrmRequests from './pages/CrmRequests'
import Customer from './pages/customer/Customer'
import { PinnedNav } from './nav/Navigator'
import { currentAddress, PortalContext } from './nav/addresses'
import Article from './pages/Article'
import ArticleEditor from './pages/ArticleEditor'
import Dashboard from './pages/Dashboard'
import Knowledge from './pages/Knowledge'
import NewTicket from './pages/NewTicket'
import Portal from './pages/Portal'
import TicketDetail from './pages/TicketDetail'
import TicketList from './pages/TicketList'
import Approvals from './pages/Approvals'
import Catalog from './pages/Catalog'
import ChangePassword from './pages/ChangePassword'
import AclForm from './pages/AclForm'
import AclList from './pages/AclList'
import SlaForm from './pages/SlaForm'
import SlaList from './pages/SlaList'
import TicketSlasList from './pages/TicketSlasList'
import { ListLayoutsProvider } from './ListTable'
import { FieldsProvider } from './FieldInputs'
import FieldForm from './pages/FieldForm'
import NewSubtask from './pages/NewSubtask'
import ProblemsList from './pages/ProblemsList'
import ProblemDetail from './pages/ProblemDetail'
import NewProblem from './pages/NewProblem'
import AssetsList from './pages/AssetsList'
import AssetDetail from './pages/AssetDetail'
import NewAsset from './pages/NewAsset'
import AssetClasses from './pages/AssetClasses'
import CompaniesList from './pages/CompaniesList'
import CompanyDetail from './pages/CompanyDetail'
import NewCompany from './pages/NewCompany'
import ContactsList from './pages/ContactsList'
import ContactDetail from './pages/ContactDetail'
import NewContact from './pages/NewContact'
import ChangesList from './pages/ChangesList'
import ChangeDetail from './pages/ChangeDetail'
import NewChange from './pages/NewChange'
import ServiceStatusPage, { NewNotice, StatusServices } from './pages/ServiceStatus'
import TimeReport from './pages/TimeReport'
import ChangeCalendar from './pages/ChangeCalendar'
import ChangeSetup from './pages/ChangeSetup'
import SubtaskDetail from './pages/SubtaskDetail'
import SubtasksList from './pages/SubtasksList'
import TaskBoard from './pages/TaskBoard'
import TableFields from './pages/TableFields'
import TablesList from './pages/TablesList'
import CategoriesList from './pages/CategoriesList'
import CategoryForm from './pages/CategoryForm'
import GroupForm from './pages/GroupForm'
import GroupsList from './pages/GroupsList'
import UserForm from './pages/UserForm'
import UsersImport from './pages/UsersImport'
import DataImport from './pages/DataImport'
import ConfigSets from './pages/ConfigSets'
import ConfigSetDetail from './pages/ConfigSetDetail'
import Cloning from './pages/Cloning'
import Connections from './pages/Connections'
import ConnectionDetail from './pages/ConnectionDetail'
import SystemLogs from './pages/SystemLogs'
import UsersList from './pages/UsersList'
import DealDetail from './pages/DealDetail'
import DealsList from './pages/DealsList'
import DealStages from './pages/DealStages'
import NewDeal from './pages/NewDeal'
import Pipeline from './pages/Pipeline'
import SalesHome from './pages/SalesHome'
import FollowUps from './pages/FollowUps'
import Organisation from './pages/Organisation'
import People from './pages/hr/People'
import EmployeeDetail, { MyDetails } from './pages/hr/EmployeeDetail'
import NewEmployee from './pages/hr/NewEmployee'
import ImportEmployees from './pages/hr/ImportEmployees'
import OrgChart from './pages/hr/OrgChart'
import CorrectionsList from './pages/hr/CorrectionsList'
import HrSetup from './pages/hr/HrSetup'
import Branding from './pages/Branding'
import Agents from './pages/Agents'
import AgentForm from './pages/AgentForm'
import AccessTokens from './pages/AccessTokens'
import PortalTicket from './pages/portal/PortalTicket'
import PortalTickets from './pages/portal/PortalTickets'
import { BrandProvider } from './brand'
import { AgentPanel } from './DeskAgentPanel'
import { VirtualAgent } from './VirtualAgent'
import VirtualAgentSettings from './pages/VirtualAgentSettings'
import MenuSections from './pages/MenuSections'
import Topics from './pages/Topics'
import TopicDesigner from './pages/TopicDesigner'
import PublicSite from './site/Site'
import SearchResults from './pages/SearchResults'
import AgentSessions from './pages/AgentSessions'
import AgentSessionDetail from './pages/AgentSessionDetail'
import SupportMailbox from './pages/SupportMailbox'
import EmailApproval from './pages/EmailApproval'
import EmailLeave from './pages/EmailLeave'
import HomepageSettings, { Home } from './pages/Homepage'
import { getHomepage } from './dashboards'
import Themes from './pages/Themes'
import HrHome from './pages/hr/HrHome'
import LeaveReport from './pages/hr/LeaveReport'
import LeaveSetup from './pages/hr/LeaveSetup'
import AttendanceSetup from './pages/hr/AttendanceSetup'
import Checklists from './pages/hr/Checklists'
import MyAttendance from './pages/hr/MyAttendance'
import Payroll, { PayrollRun } from './pages/hr/Payroll'
import PayrollSetup from './pages/hr/PayrollSetup'
import Payslips, { PayslipPage } from './pages/hr/Payslips'
import PayrollInputs from './pages/hr/PayrollInputs'
import ReviewRounds, { ReviewRound } from './pages/hr/ReviewRounds'
import Reviews, { ReviewPage } from './pages/hr/Reviews'
import CandidatePage from './pages/hr/CandidatePage'
import Hiring, { MyInterviews, OpeningPage } from './pages/hr/Hiring'
import TeamAttendance from './pages/hr/TeamAttendance'
import MyLeave from './pages/hr/MyLeave'
import MyTasks from './pages/hr/MyTasks'
import TeamLeave from './pages/hr/TeamLeave'
import { isPublicDoc } from './site/paths'
import { ErrorLine } from './RecordParts'
import { RecordHeader } from './Record'

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)

  // The buttons in approval emails work signed out, and the same when signed in.
  const emailLink = /^\/(leave-)?approval\//.test(window.location.pathname)

  useEffect(() => {
    if (emailLink) return
    api<User>('/me')
      .then(setUser)
      .catch(() => setUser(null))
  }, [emailLink])

  if (emailLink)
    return (
      <BrowserRouter>
        <Routes>
          <Route path="/approval/:token" element={<EmailApproval />} />
          <Route path="/leave-approval/:token" element={<EmailLeave />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    )

  if (user === undefined)
    return (
      <main className="center">
        <span className="muted">Loading…</span>
      </main>
    )
  const path = window.location.pathname
  // Signed out: the homepage, the public pages, and the ways in.
  if (!user)
    return (
      <BrowserRouter>
        <PublicSite user={null} onSignedIn={setUser} signIn={<SignIn onSignedIn={setUser} />} />
      </BrowserRouter>
    )
  // Help, terms and privacy stay readable when signed in.
  if (isPublicDoc(path))
    return (
      <BrowserRouter>
        <PublicSite user={user} onSignedIn={setUser} signIn={null} />
      </BrowserRouter>
    )
  // Signed in already: the ways in lead to the desk.
  if (path === '/sign-in' || path === '/sign-up') window.history.replaceState(null, '', '/')
  if (user.passwordChangeRequired)
    return (
      <Lobby>
        <ChangePassword forced onChanged={setUser} onSignOut={() => api('/auth/sign-out', { method: 'POST' }).then(() => setUser(null))} />
      </Lobby>
    )

  // Customers aren't told how the workspace's tables are set up.
  const shell = (
    <BrandProvider>
      <Shell user={user} setUser={setUser} />
    </BrandProvider>
  )
  return <BrowserRouter>{isCustomer(user) ? shell : <FieldsProvider>{shell}</FieldsProvider>}</BrowserRouter>
}

/**
 * Two shells: the desk (module menus, dashboard) for agents, managers and admins, and the
 * self-service portal (/portal/...) for everyone else. Each other portal keeps to addresses
 * of its own, and has its own shell: the CRM workspace (/crm), the only one sales people have; the
 * customer's account (/customer), beside the self-service portal; and the HR portal (/hr), for
 * everyone inside while HR is on. People without desk access get the
 * portal's routes only; their old desk links (emails, bookmarks) lead into the portal.
 * Staff can open the portal too.
 */
const HR_PATHS = /^\/hr(\/|$)/
const CRM_PATHS = /^\/crm(\/|$)/

function Shell({ user, setUser }: { user: User; setUser: (u: User | null) => void }) {
  const location = useLocation()
  const now = currentAddress(location.pathname, isStaff(user))
  if (now !== location.pathname) return <Navigate to={{ pathname: now, search: location.search, hash: location.hash }} replace />
  const staff = isStaff(user)
  const sales = isSales(user)
  const desk = staff || sales
  const dashboards = /^\/dashboards(\/|$)/.test(location.pathname)
  // HR people without the desk have their dashboards in the HR portal.
  const hr = !!user.hrEnabled && !isCustomer(user) && (HR_PATHS.test(location.pathname) || (!desk && isHr(user) && dashboards))
  const portal = !hr && (!desk || location.pathname.startsWith('/portal'))
  // The CRM is a workspace of its own; sales people have no other.
  const crm = sales || (staff && CRM_PATHS.test(location.pathname))
  const admin = user.roles.includes('admin')
  // The desk has the pages about customers and deals too, so nobody working there ends up in the CRM workspace.
  const crmPages = (at: '' | '/crm') => (
    <>
      {seesCustomers(user) && <Route path={`${at}/follow-ups`} element={<FollowUps me={user} />} />}
      {can(user, 'deals', 'read') && <Route path={`${at}/pipeline`} element={<Pipeline user={user} />} />}
      {can(user, 'deals', 'read') && <Route path={`${at}/deals`} element={<DealsList me={user} />} />}
      {can(user, 'deals', 'create') && <Route path={`${at}/deals/new`} element={<NewDeal me={user} />} />}
      {can(user, 'deals', 'read') && <Route path={`${at}/deals/:ref`} element={<DealDetail me={user} />} />}
      {can(user, 'companies', 'read') && <Route path={`${at}/companies`} element={<CompaniesList me={user} />} />}
      {can(user, 'companies', 'create') && <Route path={`${at}/companies/new`} element={<NewCompany />} />}
      {can(user, 'companies', 'read') && <Route path={`${at}/companies/:ref`} element={<CompanyDetail me={user} />} />}
      {can(user, 'contacts', 'read') && <Route path={`${at}/contacts`} element={<ContactsList me={user} />} />}
      {can(user, 'contacts', 'create') && <Route path={`${at}/contacts/new`} element={<NewContact />} />}
      {can(user, 'contacts', 'read') && <Route path={`${at}/contacts/:id`} element={<ContactDetail me={user} />} />}
      {admin && can(user, 'deals', 'read') && <Route path={`${at}/deal-stages`} element={<DealStages />} />}
    </>
  )
  const routes = (
    <Routes>
      {/* The page they chose, or the usual one: the portal for requesters, a dashboard for the desk, their deals for sales people. */}
      <Route path="/" element={<Home user={user} />} />
      {!isCustomer(user) && <Route path="/dashboards/:id?" element={<Dashboard user={user} />} />}
      {/* A customer has no settings on the server to keep one in. */}
      {!isCustomer(user) && <Route path="/account/themes" element={<Themes user={user} />} />}
      {!isCustomer(user) && <Route path="/account/homepage" element={<HomepageSettings user={user} />} />}
      {isCustomer(user) && <Route path="/customer/:section?" element={<Customer user={user} />} />}
      {desk && seesCustomers(user) && <Route path="/crm" element={<SalesHome user={user} />} />}
      {desk && seesCustomers(user) && <Route path="/crm/requests" element={<CrmRequests me={user} />} />}
      <Route path="/portal" element={<Portal user={user} />} />
      {can(user, 'incidents', 'create') && <Route path="/portal/report" element={<NewTicket user={user} kind="incident" />} />}
      {can(user, 'requests', 'create') && <Route path="/portal/request" element={<NewTicket user={user} kind="request" />} />}
      <Route path="/portal/tickets" element={<PortalTickets user={user} />} />
      {can(user, 'services', 'read') && <Route path="/portal/status" element={<ServiceStatusPage user={user} />} />}
      <Route path="/portal/tickets/:ref" element={<PortalTicket user={user} />} />
      {can(user, 'knowledge', 'read') && <Route path="/portal/kb" element={<Knowledge user={user} />} />}
      {can(user, 'knowledge', 'read') && <Route path="/portal/kb/:slug" element={<Article />} />}
      {user.roles.includes('approver') && <Route path="/portal/approvals" element={<Approvals />} />}
      {!isCustomer(user) && <Route path="/account/tokens" element={<AccessTokens />} />}
      {user.hrEnabled && <Route path="/account/details" element={<MyDetails />} />}
      {/* The HR portal. */}
      {user.hrEnabled && (
        <>
          <Route path="/hr" element={<HrHome user={user} />} />
          <Route path="/hr/people" element={<People />} />
          <Route path="/hr/me" element={<MyDetails />} />
          <Route path="/hr/people/chart" element={<OrgChart />} />
          <Route path="/hr/leave" element={<MyLeave />} />
          <Route path="/hr/leave/team" element={<TeamLeave />} />
          <Route path="/hr/attendance" element={<MyAttendance />} />
          <Route path="/hr/attendance/team" element={<TeamAttendance />} />
          <Route path="/hr/payslips" element={<Payslips />} />
          <Route path="/hr/payslips/:id" element={<PayslipPage />} />
          <Route path="/hr/reviews" element={<Reviews />} />
          <Route path="/hr/reviews/:id" element={<ReviewPage />} />
          <Route path="/hr/openings" element={<Hiring />} />
          <Route path="/hr/openings/:id" element={<OpeningPage />} />
          <Route path="/hr/candidates/:id" element={<CandidatePage />} />
          <Route path="/hr/interviews" element={<MyInterviews />} />
          <Route path="/hr/tasks" element={<MyTasks />} />
          <Route path="/hr/people/:ref" element={<EmployeeDetail />} />
        </>
      )}
      {isHr(user) && (
        <>
          <Route path="/hr/people/new" element={<NewEmployee />} />
          <Route path="/hr/people/import" element={<ImportEmployees />} />
          <Route path="/hr/corrections" element={<CorrectionsList />} />
          <Route path="/hr/setup" element={<HrSetup me={user} />} />
          <Route path="/hr/payroll" element={<Payroll />} />
          <Route path="/hr/payroll/setup" element={<PayrollSetup />} />
          <Route path="/hr/payroll/:id" element={<PayrollRun />} />
          <Route path="/hr/payroll/inputs" element={<PayrollInputs />} />
          <Route path="/hr/reviews/rounds" element={<ReviewRounds />} />
          <Route path="/hr/reviews/rounds/:id" element={<ReviewRound />} />
          <Route path="/hr/attendance/setup" element={<AttendanceSetup />} />
          <Route path="/hr/checklists" element={<Checklists />} />
          <Route path="/hr/leave/setup" element={<LeaveSetup />} />
          <Route path="/hr/leave/report" element={<LeaveReport />} />
        </>
      )}
      {!staff && (
        <>
          <Route path="/tickets" element={<Navigate to="/portal/tickets" replace />} />
          <Route path="/tickets/new" element={<NewTicketRedirect />} />
          <Route path="/tickets/:ref" element={<ToPortal base="/portal/tickets" />} />
          <Route path="/incidents/new" element={<ToPortal base="/portal/report" />} />
          <Route path="/requests/new" element={<ToPortal base="/portal/request" />} />
          <Route path="/kb" element={<Navigate to="/portal/kb" replace />} />
          <Route path="/status" element={<Navigate to="/portal/status" replace />} />
          <Route path="/kb/:slug" element={<ToPortal base="/portal/kb" />} />
          <Route path="/approvals" element={<Navigate to="/portal/approvals" replace />} />
        </>
      )}
      {desk && (
        <>
          <Route path="/search" element={<SearchResults />} />
          {crmPages('/crm')}
          {staff && crmPages('')}
        </>
      )}
      {staff && (
        <>

      {can(user, 'knowledge', 'read') && <Route path="/kb" element={<Knowledge user={user} />} />}
      {can(user, 'knowledge', 'create') && <Route path="/kb/new" element={<ArticleEditor />} />}
      {can(user, 'knowledge', 'write') && <Route path="/kb/:slug/edit" element={<ArticleEditor />} />}
      {can(user, 'knowledge', 'read') && <Route path="/kb/:slug" element={<Article />} />}

      {can(user, 'incidents', 'read') && <Route path="/incidents" element={<TicketList user={user} type="incident" />} />}
      {can(user, 'incidents', 'create') && <Route path="/incidents/new" element={<NewTicket user={user} kind="incident" />} />}
      {can(user, 'requests', 'read') && <Route path="/requests" element={<TicketList user={user} type="service_request" />} />}
      {can(user, 'requests', 'create') && <Route path="/requests/new" element={<NewTicket user={user} kind="request" />} />}
      <Route path="/tickets" element={<TicketList user={user} />} />
      <Route path="/tickets/new" element={<NewTicketRedirect />} />
      <Route path="/tickets/:ref" element={<TicketDetail user={user} />} />
      {can(user, 'subtasks', 'read') && <Route path="/subtasks" element={<SubtasksList me={user} />} />}
      {staff && <Route path="/board" element={<TaskBoard user={user} />} />}
      {can(user, 'subtasks', 'create') && <Route path="/subtasks/new" element={<NewSubtask />} />}
      {can(user, 'subtasks', 'read') && <Route path="/subtasks/:ref" element={<SubtaskDetail />} />}

      {can(user, 'problems', 'read') && <Route path="/problems" element={<ProblemsList me={user} />} />}
      {can(user, 'problems', 'create') && <Route path="/problems/new" element={<NewProblem />} />}
      {can(user, 'problems', 'read') && <Route path="/problems/:ref" element={<ProblemDetail user={user} />} />}

      {can(user, 'changes', 'read') && <Route path="/changes" element={<ChangesList me={user} />} />}
      {can(user, 'services', 'read') && <Route path="/status" element={<ServiceStatusPage user={user} />} />}
      {can(user, 'status_notices', 'create') && <Route path="/status/new" element={<NewNotice />} />}
      {can(user, 'services', 'write') && <Route path="/status/services" element={<StatusServices />} />}
      {isStaff(user) && <Route path="/time" element={<TimeReport me={user} />} />}
      {can(user, 'changes', 'read') && <Route path="/changes/calendar" element={<ChangeCalendar me={user} />} />}
      {can(user, 'changes', 'read') && <Route path="/changes/setup" element={<ChangeSetup me={user} />} />}
      {can(user, 'changes', 'create') && <Route path="/changes/new" element={<NewChange />} />}
      <Route path="/changes/:ref" element={<ChangeDetail me={user} />} />

      {can(user, 'assets', 'read') && <Route path="/assets" element={<AssetsList me={user} />} />}
      {can(user, 'assets', 'create') && <Route path="/assets/new" element={<NewAsset me={user} />} />}
      {can(user, 'assets', 'read') && <Route path="/assets/:ref" element={<AssetDetail me={user} />} />}
      {admin && can(user, 'assets', 'read') && <Route path="/asset-classes" element={<AssetClasses />} />}

      {can(user, 'users', 'read') && <Route path="/users" element={<UsersList me={user} />} />}
      {can(user, 'users', 'create') && <Route path="/users/new" element={<UserForm me={user} />} />}
      {can(user, 'users', 'create') && <Route path="/users/import" element={<UsersImport />} />}
      {canImport(user) && <Route path="/import" element={<DataImport me={user} />} />}
      {can(user, 'users', 'read') && <Route path="/users/:id" element={<UserForm me={user} />} />}

      {can(user, 'groups', 'read') && <Route path="/groups" element={<GroupsList me={user} />} />}
      {can(user, 'groups', 'create') && <Route path="/groups/new" element={<GroupForm me={user} />} />}
      {can(user, 'groups', 'read') && <Route path="/groups/:id" element={<GroupForm me={user} />} />}

      {(staff || can(user, 'categories', 'write')) && <Route path="/categories" element={<CategoriesList me={user} />} />}
      {can(user, 'categories', 'create') && <Route path="/categories/new" element={<CategoryForm me={user} />} />}
      {(staff || can(user, 'categories', 'write')) && <Route path="/categories/:id" element={<CategoryForm me={user} />} />}
      <Route path="/routing" element={<Navigate to="/categories" replace />} />

      {can(user, 'catalog', 'write') && <Route path="/catalog" element={<Catalog />} />}
      {can(user, 'catalog', 'write') && <Route path="/catalog/:id" element={<Catalog />} />}

      {admin && <Route path="/acl" element={<AclList />} />}
      {admin && <Route path="/acl/new" element={<AclForm />} />}
      {admin && <Route path="/acl/:id" element={<AclForm />} />}
      {admin && <Route path="/access" element={<Navigate to="/acl" replace />} />}
      {admin && <Route path="/organisation" element={<Organisation onAccessChanged={setUser} />} />}
      {admin && <Route path="/support-mailbox" element={<SupportMailbox />} />}
      {admin && <Route path="/config-sets" element={<ConfigSets />} />}
      {admin && <Route path="/config-sets/:id" element={<ConfigSetDetail />} />}
      {admin && <Route path="/cloning" element={<Cloning />} />}
      {admin && <Route path="/connections" element={<Connections />} />}
      {admin && <Route path="/connections/:id" element={<ConnectionDetail />} />}
      {admin && <Route path="/system-logs" element={<SystemLogs />} />}
      {admin && <Route path="/tables" element={<TablesList />} />}
      {admin && <Route path="/tables/:table" element={<TableFields />} />}
      {admin && <Route path="/tables/:table/fields/new" element={<FieldForm />} />}
      {admin && <Route path="/tables/:table/fields/:key" element={<FieldForm />} />}

      {can(user, 'slas', 'read') && <Route path="/slas" element={<SlaList me={user} />} />}
      {can(user, 'slas', 'create') && <Route path="/slas/new" element={<SlaForm me={user} />} />}
      {can(user, 'slas', 'read') && <Route path="/slas/:id" element={<SlaForm me={user} />} />}
      {can(user, 'slas', 'read') && <Route path="/ticket-slas" element={<TicketSlasList />} />}
      {(user.roles.includes('approver') || can(user, 'changes', 'read')) && <Route path="/approvals" element={<Approvals />} />}
      {admin && <Route path="/menu" element={<MenuSections me={user} />} />}
      {admin && <Route path="/branding" element={<Branding />} />}
      {admin && <Route path="/agents" element={<Agents />} />}
      {admin && <Route path="/agentdesk" element={<VirtualAgentSettings me={user} />} />}
      {admin && <Route path="/topics" element={<Topics />} />}
      {admin && <Route path="/topics/new" element={<TopicDesigner />} />}
      {admin && <Route path="/topics/:id" element={<TopicDesigner />} />}
      {admin && <Route path="/agents/new" element={<AgentForm />} />}
      {admin && <Route path="/agents/:id" element={<AgentForm />} />}
      {admin && <Route path="/agent-sessions" element={<AgentSessions />} />}
      {admin && <Route path="/agent-sessions/:id" element={<AgentSessionDetail />} />}
        </>
      )}
      <Route
        path="/account/password"
        element={
          <section className="narrow">
            <RecordHeader title="Change password" />
            <ChangePassword onChanged={setUser} />
          </section>
        }
      />
      <Route path="*" element={<NotFound />} />
    </Routes>
  )

  if (portal) {
    // A customer's own account, beside the self-service portal.
    const account = isCustomer(user) && !location.pathname.startsWith('/portal')
    const page = (
      <div className="shell portal-shell">
        {account ? <CustomerBar user={user} onSignedOut={() => setUser(null)} onChanged={setUser} /> : <PortalBar user={user} onSignedOut={() => setUser(null)} onChanged={setUser} />}
        <main className={dashboards ? 'content' : 'content portal-content'}>{routes}</main>
        {!isCustomer(user) && <VirtualAgent user={user} />}
      </div>
    )
    return <PortalContext value={account ? 'customer' : 'portal'}>{isCustomer(user) ? page : <ListLayoutsProvider me={user}>{page}</ListLayoutsProvider>}</PortalContext>
  }
  if (hr)
    return (
      <PortalContext value="hr">
        <ListLayoutsProvider me={user}>
          <div className="shell portal-shell crm-shell">
            <HrBar user={user} onSignedOut={() => setUser(null)} onChanged={setUser} />
            <main className="content">{routes}</main>
          </div>
        </ListLayoutsProvider>
      </PortalContext>
    )
  if (crm)
    return (
      <PortalContext value="crm">
        <ListLayoutsProvider me={user}>
          <div className="shell portal-shell crm-shell">
            <CrmBar user={user} onSignedOut={() => setUser(null)} onChanged={setUser} />
            <main className="content">{routes}</main>
          </div>
        </ListLayoutsProvider>
      </PortalContext>
    )
  return (
    <ListLayoutsProvider me={user}>
    <div className="shell">
      <TopBar user={user} onSignedOut={() => setUser(null)} onChanged={setUser} />
      <PinnedNav user={user} />
      <main className="content">{routes}</main>
      {staff && <AgentPanel user={user} />}
    </div>
    </ListLayoutsProvider>
  )
}

/** A desk link for someone without desk access: the same page in the portal, query kept. */
function ToPortal({ base }: { base: string }) {
  const { ref, slug } = useParams()
  const { search } = useLocation()
  const tail = ref ?? slug
  return <Navigate to={`${base}${tail ? `/${encodeURIComponent(tail)}` : ''}${search}`} replace />
}

/** Old links (/tickets/new?item=…, ?type=request) go to the form for their type. */
function NewTicketRedirect() {
  const [params] = useSearchParams()
  const request = params.get('item') || params.get('type') === 'request'
  return <Navigate to={`${request ? '/requests/new' : '/incidents/new'}${params.size ? `?${params}` : ''}`} replace />
}

function NotFound() {
  const { pathname, search } = useLocation()
  // Their homepage can go, or stop being theirs to see: home would only lead back here.
  const home = getHomepage() === pathname + search
  return (
    <section className="narrow">
      <h1>Page not found</h1>
      <p className="muted">
        The page doesn’t exist, or your access doesn’t include it. {home ? <Link to="/account/homepage">Choose another homepage</Link> : <Link to="/">Go home</Link>}
      </p>
    </section>
  )
}

function SignIn({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const user = await api<User>('/auth/sign-in', { body: { email: form.get('email'), password: form.get('password') } })
      // From the homepage's sign-in page to the desk.
      if (window.location.pathname === '/sign-in') window.history.replaceState(null, '', '/')
      onSignedIn(user)
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 401
          ? 'Wrong email or password.'
          : e instanceof ApiError && e.status === 429
            ? 'Too many attempts. Wait a minute, then try again.'
            : 'Could not sign in. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Lobby>
      <form className="card" onSubmit={submit}>
        <h1>Sign in</h1>
        <label>
          Email
          <input name="email" type="email" autoComplete="username" required autoFocus />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <ErrorLine>{error}</ErrorLine>
        <button type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="muted small">Forgot your password? Your IT admin can reset it.</p>
        <p className="muted small">
          New here? <Link to="/sign-up">Create a workspace</Link> or go <Link to="/">back to the homepage</Link>.
        </p>
      </form>
    </Lobby>
  )
}

/** The way in: the flow scene with the headline, and the form on its own panel. */
function Lobby({ children }: { children: ReactNode }) {
  return (
    <div className="lobby">
      <section className="scene">
        <SignInScene />
        <div className="scene-brand">
          <Logo size={32} />
        </div>
        <div className="scene-copy">
          <p className="scene-headline">The desk your whole company asks</p>
          <p className="scene-sub">Report a problem, ask for something, and follow it through to done</p>
        </div>
      </section>
      <main className="lobby-panel">{children}</main>
    </div>
  )
}

