import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router'
import { api, ApiError, can, canImport, isCustomer, isHr, isSales, isStaff, seesApprovals, seesCustomers, setsUp, type User, usesDesk } from './api'
import { Logo } from './Logo'
import SignInScene from './SignInScene'
import { TopBar } from './TopBar'
import { CustomerBar, PortalBar } from './PortalBar'
import { CrmBar } from './CrmBar'
import { useOwnHr } from './hr'
import { EmployeeBar, HrBar } from './HrBar'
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
import { ChoosePassword, ForgotPassword, SignIn } from './pages/SignIn'
import { TwoStepForced, TwoStepSettings } from './TwoStep'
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
import BillingSettings from './pages/BillingSettings'
import NewSalesDocument from './pages/NewSalesDocument'
import SalesDocumentDetail from './pages/SalesDocumentDetail'
import SalesDocumentsList from './pages/SalesDocumentsList'
import { KINDS } from './salesDocuments'
import AssetLabels from './pages/AssetLabels'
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
import PeopleFromAccounts from './pages/hr/PeopleFromAccounts'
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
import NotificationRules from './pages/NotificationRules'
import Reports from './pages/Reports'
import ReportDetail from './pages/ReportDetail'
import ReportForm from './pages/ReportForm'
import Webhooks from './pages/Webhooks'
import WebhookForm from './pages/WebhookForm'
import RestRequests from './pages/RestRequests'
import RestRequestForm from './pages/RestRequestForm'
import RestMethodForm from './pages/RestMethodForm'
import NotificationRuleForm from './pages/NotificationRuleForm'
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
import HrHome, { HrWorkHome } from './pages/hr/HrHome'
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
import { RecordHeader } from './Record'

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [problem, setProblem] = useState('')

  // Links in emails work signed out, and the same when signed in.
  const [emailLink] = useState(() => /^\/((leave-)?approval\/|(reset-password|signup\/confirm)$)/.test(window.location.pathname))

  useEffect(() => {
    if (emailLink) return
    api<User>('/me')
      .then(setUser)
      // Too many requests, or a server that's down, doesn't mean signed out.
      .catch((e) => (e instanceof ApiError && [401, 403].includes(e.status) ? setUser(null) : setProblem(e instanceof ApiError && e.status === 429 ? 'You’ve made a lot of requests in a short time. Wait a minute, then try again. You’re still signed in.' : 'FlowDesk can’t be reached right now. Try again in a minute.')))
  }, [emailLink])

  if (emailLink)
    return (
      <BrowserRouter>
        <Routes>
          <Route path="/approval/:token" element={<EmailApproval />} />
          <Route path="/leave-approval/:token" element={<EmailLeave />} />
          <Route path="/reset-password" element={<Lobby><ChoosePassword why="reset" /></Lobby>} />
          <Route path="/signup/confirm" element={<Lobby><ChoosePassword why="sign-up" /></Lobby>} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    )

  if (user === undefined && problem)
    return (
      <Lobby>
        <div className="card" role="alert">
          <h1>One moment</h1>
          <p>{problem}</p>
          <button type="button" onClick={() => window.location.reload()}>
            Try again
          </button>
        </div>
      </Lobby>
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
        <PublicSite user={null} signIn={<Lobby><SignIn onSignedIn={setUser} /></Lobby>} forgot={<Lobby><ForgotPassword /></Lobby>} />
      </BrowserRouter>
    )
  // Help, terms and privacy stay readable when signed in.
  if (isPublicDoc(path))
    return (
      <BrowserRouter>
        <PublicSite user={user} signIn={null} forgot={null} />
      </BrowserRouter>
    )
  // Signed in already: the ways in lead to the desk.
  if (['/sign-in', '/sign-up', '/forgot-password'].includes(path)) window.history.replaceState(null, '', '/')
  const signOut = () => void api('/auth/sign-out', { method: 'POST' }).then(() => setUser(null))
  if (user.passwordChangeRequired)
    return (
      <Lobby>
        <ChangePassword forced onChanged={setUser} onSignOut={signOut} />
      </Lobby>
    )
  if (user.twoStepRequired)
    return (
      <Lobby>
        <TwoStepForced onDone={setUser} onSignOut={signOut} />
      </Lobby>
    )

  // Signing out leads to the homepage, not back to the page they were on.
  const change = (next: User | null) => {
    if (!next) window.history.replaceState(null, '', '/')
    setUser(next)
  }
  // Customers aren't told how the workspace's tables are set up.
  const shell = (
    <BrandProvider>
      <Shell user={user} setUser={change} />
    </BrandProvider>
  )
  // A router of its own: the signed-out one would still be at /sign-in, which is no page here.
  return <BrowserRouter key="app">{isCustomer(user) ? shell : <FieldsProvider>{shell}</FieldsProvider>}</BrowserRouter>
}

/**
 * Two shells: the desk (module menus, dashboard) for agents, managers, admins and people with a
 * role for one part of it, and the
 * self-service portal (/portal/...) for everyone else. Each other portal keeps to addresses
 * of its own, and has its own shell: the CRM workspace (/crm), the only one sales people have; the
 * customer's account (/customer), beside the self-service portal; and while HR is on the employee
 * portal (/employee), for everyone inside, and the HR portal (/hr), for people in HR. People without desk access get the
 * portal's routes only; their old desk links (emails, bookmarks) lead into the portal.
 * Staff can open the portal too.
 */
const HR_PATHS = /^\/hr(\/|$)/
const EMPLOYEE_PATHS = /^\/employee(\/|$)/
const CRM_PATHS = /^\/crm(\/|$)/

function Shell({ user: signedIn, setUser }: { user: User; setUser: (u: User | null) => void }) {
  const user = useOwnHr(signedIn)
  const location = useLocation()
  const now = currentAddress(location.pathname, usesDesk(user), isHr(user))
  if (now !== location.pathname) return <Navigate to={{ pathname: now, search: location.search, hash: location.hash }} replace />
  // Everyone at the desk; what each sees there is up to the access rules.
  const staff = usesDesk(user)
  const works = isStaff(user)
  const tickets = can(user, 'incidents', 'read') || can(user, 'requests', 'read')
  const sales = isSales(user)
  const desk = staff || sales
  const dashboards = /^\/dashboards(\/|$)/.test(location.pathname)
  // HR people without the desk have their dashboards in the HR portal.
  const hr = isHr(user) && !isCustomer(user) && (HR_PATHS.test(location.pathname) || (!desk && dashboards)) ? 'hr' : !!user.hrEnabled && !isCustomer(user) && EMPLOYEE_PATHS.test(location.pathname) && 'employee'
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
      {(['quote', 'invoice'] as const).map((kind) => {
        const path = KINDS[kind].path
        return (
          <Fragment key={kind}>
            {can(user, path, 'read') && <Route path={`${at}/${path}`} element={<SalesDocumentsList key={kind} me={user} kind={kind} />} />}
            {can(user, path, 'create') && <Route path={`${at}/${path}/new`} element={<NewSalesDocument key={kind} me={user} kind={kind} />} />}
            {can(user, path, 'read') && <Route path={`${at}/${path}/:ref`} element={<SalesDocumentDetail key={kind} me={user} kind={kind} />} />}
          </Fragment>
        )
      })}
      {admin && can(user, 'invoices', 'read') && <Route path={`${at}/billing-settings`} element={<BillingSettings />} />}
      {can(user, 'companies', 'read') && <Route path={`${at}/companies`} element={<CompaniesList me={user} />} />}
      {can(user, 'companies', 'create') && <Route path={`${at}/companies/new`} element={<NewCompany />} />}
      {can(user, 'companies', 'read') && <Route path={`${at}/companies/:ref`} element={<CompanyDetail me={user} />} />}
      {can(user, 'contacts', 'read') && <Route path={`${at}/contacts`} element={<ContactsList me={user} />} />}
      {can(user, 'contacts', 'create') && <Route path={`${at}/contacts/new`} element={<NewContact />} />}
      {can(user, 'contacts', 'read') && <Route path={`${at}/contacts/:id`} element={<ContactDetail me={user} />} />}
      {setsUp(user, 'deals') && <Route path={`${at}/deal-stages`} element={<DealStages />} />}
    </>
  )
  // HR's pages are in the employee and HR portals, each with its own part of them (currentAddress), and in the desk for those who work there.
  const hrPages = (home: string, people: string, at: string) => (
    <>
      {user.hrEnabled && (
        <>
          <Route path={home} element={at === '/hr' ? <HrWorkHome /> : <HrHome user={user} />} />
          <Route path={people} element={<People />} />
          <Route path={`${at}/me`} element={<MyDetails user={user} />} />
          <Route path={`${people}/chart`} element={<OrgChart />} />
          <Route path={`${at}/leave`} element={<MyLeave />} />
          <Route path={`${at}/leave/team`} element={<TeamLeave />} />
          <Route path={`${at}/attendance`} element={<MyAttendance />} />
          <Route path={`${at}/attendance/team`} element={<TeamAttendance />} />
          <Route path={`${at}/payslips`} element={<Payslips />} />
          <Route path={`${at}/payslips/:id`} element={<PayslipPage />} />
          <Route path={`${at}/reviews`} element={<Reviews />} />
          <Route path={`${at}/reviews/:id`} element={<ReviewPage />} />
          <Route path={`${at}/openings`} element={<Hiring />} />
          <Route path={`${at}/openings/:id`} element={<OpeningPage />} />
          <Route path={`${at}/candidates/:id`} element={<CandidatePage />} />
          <Route path={`${at}/interviews`} element={<MyInterviews />} />
          <Route path={`${at}/tasks`} element={<MyTasks />} />
          <Route path={`${people}/:ref`} element={<EmployeeDetail me={user} />} />
        </>
      )}
      {isHr(user) && (
        <>
          <Route path={`${people}/new`} element={<NewEmployee />} />
          <Route path={`${people}/from-accounts`} element={<PeopleFromAccounts />} />
          <Route path={`${people}/import`} element={<ImportEmployees />} />
          <Route path={`${at}/corrections`} element={<CorrectionsList />} />
          <Route path={`${at}/setup`} element={<HrSetup me={user} />} />
          <Route path={`${at}/payroll`} element={<Payroll />} />
          <Route path={`${at}/payroll/setup`} element={<PayrollSetup />} />
          <Route path={`${at}/payroll/:id`} element={<PayrollRun />} />
          <Route path={`${at}/payroll/inputs`} element={<PayrollInputs />} />
          <Route path={`${at}/reviews/rounds`} element={<ReviewRounds />} />
          <Route path={`${at}/reviews/rounds/:id`} element={<ReviewRound />} />
          <Route path={`${at}/attendance/setup`} element={<AttendanceSetup />} />
          <Route path={`${at}/checklists`} element={<Checklists />} />
          <Route path={`${at}/leave/setup`} element={<LeaveSetup />} />
          <Route path={`${at}/leave/report`} element={<LeaveReport />} />
        </>
      )}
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
      {user.hrEnabled && <Route path="/account/details" element={<MyDetails user={user} />} />}
      {hrPages('/employee', '/employee/people', '/employee')}
      {isHr(user) && hrPages('/hr', '/hr/people', '/hr')}
      {staff && hrPages('/people/home', '/people', '/people')}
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
      {tickets && <Route path="/tickets" element={<TicketList user={user} />} />}
      <Route path="/tickets/new" element={<NewTicketRedirect />} />
      {tickets && <Route path="/tickets/:ref" element={<TicketDetail user={user} />} />}
      {can(user, 'subtasks', 'read') && <Route path="/subtasks" element={<SubtasksList me={user} />} />}
      {works && <Route path="/board" element={<TaskBoard user={user} />} />}
      {can(user, 'subtasks', 'create') && <Route path="/subtasks/new" element={<NewSubtask />} />}
      {can(user, 'subtasks', 'read') && <Route path="/subtasks/:ref" element={<SubtaskDetail />} />}

      {can(user, 'problems', 'read') && <Route path="/problems" element={<ProblemsList me={user} />} />}
      {can(user, 'problems', 'create') && <Route path="/problems/new" element={<NewProblem />} />}
      {can(user, 'problems', 'read') && <Route path="/problems/:ref" element={<ProblemDetail user={user} />} />}

      {can(user, 'changes', 'read') && <Route path="/changes" element={<ChangesList me={user} />} />}
      {can(user, 'services', 'read') && <Route path="/status" element={<ServiceStatusPage user={user} />} />}
      {can(user, 'status_notices', 'create') && <Route path="/status/new" element={<NewNotice />} />}
      {can(user, 'services', 'write') && <Route path="/status/services" element={<StatusServices />} />}
      {usesDesk(user) && <Route path="/reports" element={<Reports />} />}
      {usesDesk(user) && <Route path="/reports/new" element={<ReportForm key="new" me={user} />} />}
      {usesDesk(user) && <Route path="/reports/:id" element={<ReportDetail />} />}
      {usesDesk(user) && <Route path="/reports/:id/edit" element={<ReportForm me={user} />} />}
      {works && <Route path="/time" element={<TimeReport me={user} />} />}
      {can(user, 'changes', 'read') && <Route path="/changes/calendar" element={<ChangeCalendar me={user} />} />}
      {can(user, 'changes', 'read') && <Route path="/changes/setup" element={<ChangeSetup me={user} />} />}
      {can(user, 'changes', 'create') && <Route path="/changes/new" element={<NewChange />} />}
      <Route path="/changes/:ref" element={<ChangeDetail me={user} />} />

      {can(user, 'assets', 'read') && <Route path="/assets" element={<AssetsList me={user} />} />}
      {can(user, 'assets', 'read') && <Route path="/assets/labels" element={<AssetLabels />} />}
      {can(user, 'assets', 'create') && <Route path="/assets/new" element={<NewAsset me={user} />} />}
      {can(user, 'assets', 'read') && <Route path="/assets/:ref" element={<AssetDetail me={user} />} />}
      {setsUp(user, 'assets') && <Route path="/asset-classes" element={<AssetClasses />} />}

      {can(user, 'users', 'read') && <Route path="/users" element={<UsersList me={user} />} />}
      {can(user, 'users', 'create') && <Route path="/users/new" element={<UserForm me={user} />} />}
      {can(user, 'users', 'create') && <Route path="/users/import" element={<UsersImport me={user} />} />}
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
      {seesApprovals(user) && <Route path="/approvals" element={<Approvals />} />}
      {admin && <Route path="/webhooks" element={<Webhooks />} />}
      {admin && <Route path="/webhooks/new" element={<WebhookForm key="new" />} />}
      {admin && <Route path="/webhooks/:id" element={<WebhookForm />} />}
      {admin && <Route path="/rest-requests" element={<RestRequests />} />}
      {admin && <Route path="/rest-requests/new" element={<RestRequestForm key="new" />} />}
      {admin && <Route path="/rest-requests/:id" element={<RestRequestForm />} />}
      {admin && <Route path="/rest-requests/:id/methods/new" element={<RestMethodForm key="new" />} />}
      {admin && <Route path="/rest-requests/:id/methods/:method" element={<RestMethodForm />} />}
      {admin && <Route path="/notification-rules" element={<NotificationRules />} />}
      {admin && <Route path="/notification-rules/new" element={<NotificationRuleForm key="new" me={user} />} />}
      {admin && <Route path="/notification-rules/:id" element={<NotificationRuleForm me={user} />} />}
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
            <RecordHeader title={isCustomer(user) ? 'Change password' : 'Password and two-step sign-in'} />
            <ChangePassword onChanged={setUser} />
            {!isCustomer(user) && <TwoStepSettings />}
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
      <PortalContext value={hr}>
        <ListLayoutsProvider me={user}>
          <div className="shell portal-shell crm-shell">
            {hr === 'hr' ? <HrBar user={user} onSignedOut={() => setUser(null)} onChanged={setUser} /> : <EmployeeBar user={user} onSignedOut={() => setUser(null)} onChanged={setUser} />}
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
      {works && <AgentPanel user={user} />}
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

