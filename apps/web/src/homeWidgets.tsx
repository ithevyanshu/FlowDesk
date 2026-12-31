// The widgets on dashboards that load their own figures: sales, HR, and one person's own work.
import {
  api,
  AVAILABILITY_LABEL,
  can,
  formatDate,
  type Group,
  isHr,
  isSales,
  isStaff,
  type Page,
  ROLE_LABEL,
  seesCustomers,
  seesEveryDeal,
  STATUS_LABEL,
  SUBTASK_STATUS_LABEL,
  type SubtaskListItem,
  type TicketListItem,
  type User,
  usesDesk,
} from './api'
import type { CustomerActivity } from './activities'
import { AssetState, type AssetListItem } from './assets'
import { ChangeState, type ChangeListItem } from './changes'
import { CloseDate, money, type Deal, type DealSummary } from './deals'
import { formatDay, type Employee, type EmployeeListItem, type HrMe } from './hr'
import { monthText } from './attendance'
import { spanText, todayText, type LeaveRequest, type LeaveSpan } from './leave'
import type { ChecklistTask } from './moves'
import { AttendancePanel, LeaveLeft, PayslipsPanel, TimeOff } from './pages/hr/MyPanels'
import { ProblemState, type ProblemListItem } from './problems'
import { FollowUpsPanel, ForecastPanel, PipelinePanel, QuietPanel, WinRatePanel, type SalesFigures } from './SalesFigures'
import { useShared } from './useShared'
import type { Widget } from './WidgetGrid'
import { LoadedStat, RowList, WidgetPanel, type Row } from './WidgetPanel'

/** A widget and the part of the *Add widget* menu it's in. */
export type HomeWidget = Widget & { group: 'Service desk' | 'CRM' | 'HR' | 'Your work' }

const OPEN_TICKETS = 'new,pending_approval,assigned,in_progress,on_hold'
const query = (values: Record<string, string>) => new URLSearchParams(values).toString()
const inDays = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return d.toLocaleDateString('en-CA')
}

/** The dashboards FlowDesk comes with, by id, and the widgets each starts with. Widgets someone may not see are left out. */
const READY: { id: string; name: string; widgets: string[] }[] = [
  { id: 'crm', name: 'CRM', widgets: ['crm-open', 'crm-worth', 'crm-late', 'crm-asked', 'pipeline', 'forecast', 'win-rate', 'crm-next', 'my-follow-ups', 'quiet', 'follow-ups'] },
  { id: 'hr', name: 'HR', widgets: ['hr-people', 'hr-leave', 'hr-corrections', 'hr-tasks', 'hr-away', 'hr-new', 'hr-probation', 'hr-openings', 'hr-payroll', 'leave-left', 'time-off', 'payslips', 'attendance'] },
  {
    id: 'me',
    name: 'My work',
    widgets: ['my-open', 'my-subtask-count', 'my-approvals', 'my-raised', 'my-tickets', 'me', 'my-requests', 'my-subtasks', 'my-changes', 'my-problems', 'my-follow-ups', 'hr-task-list', 'my-assets', 'leave-left', 'time-off', 'payslips', 'attendance'],
  },
]
/** Whether the service desk's own dashboard is for them: it counts every ticket. */
export const seesDeskFigures = (user: User) => isStaff(user) || (usesDesk(user) && can(user, 'reports', 'read') && can(user, 'groups', 'read'))
/** Their own work comes first for anyone whose job isn't the desk, sales or HR as a whole. */
const startsWithOwn = (user: User) => !seesDeskFigures(user) && (usesDesk(user) || !(isSales(user) || isHr(user)))
/** The ones this person has a use for, the one they start with first. */
export const readyDashboards = (user: User) => (startsWithOwn(user) ? [...READY].reverse() : READY).filter((d) => (d.id === 'crm' ? (usesDesk(user) || isSales(user)) && seesCustomers(user) : d.id === 'hr' ? !!user.hrEnabled : true))

/** Every widget of these this person may add. `hr` is their place in HR, when the workspace keeps employee records. */
export function homeWidgets(user: User, hr: HrMe | null, T: (id: string, fallback: string) => string = (_, f) => f): HomeWidget[] {
  const staff = isStaff(user)
  const list: HomeWidget[] = []
  const add = (group: HomeWidget['group'], id: string, name: string, defaultW: number, show: (title: string) => Widget['content']) => {
    const title = T(id, name)
    list.push({ id, group, title, defaultW, minW: defaultW === 15 ? 10 : 15, content: show(title) })
  }

  if ((usesDesk(user) || isSales(user)) && seesCustomers(user)) {
    const deals = can(user, 'deals', 'read')
    if (deals) {
      add('CRM', 'forecast', 'Sales forecast this quarter', 20, (title) => <Figures title={title}>{(figures) => <ForecastPanel title={title} figures={figures} />}</Figures>)
      add('CRM', 'pipeline', 'Pipeline by stage', 20, (title) => <Figures title={title}>{(figures) => <PipelinePanel title={title} figures={figures} />}</Figures>)
      add('CRM', 'win-rate', 'Win rate', 20, (title) => <Figures title={title}>{(figures) => <WinRatePanel title={title} figures={figures} />}</Figures>)
      add('CRM', 'quiet', 'Deals gone quiet', 40, (title) => <Figures title={title}>{(figures) => <QuietPanel title={title} figures={figures} />}</Figures>)
      add('CRM', 'follow-ups', 'Overdue follow-ups', 20, (title) => <FollowUps title={title} path="/activities?overdue=true&pageSize=6" everyone={seesEveryDeal(user)} empty="Nothing is overdue" />)
      add('CRM', 'crm-open', 'Open deals', 15, (title) => <OpenDeals title={title} />)
      add('CRM', 'crm-worth', 'Worth of open deals', 15, (title) => <OpenWorth title={title} />)
      add('CRM', 'crm-late', 'Deals past their close date', 15, (title) => <Count title={title} path={`/deals?${query({ kind: 'open', closeBefore: todayText() })}`} to={`/crm/deals?${query({ kind: 'open', closeBefore: todayText() })}`} />)
      add('CRM', 'crm-next', 'Closing next', 40, (title) => <ClosingNext title={title} />)
    }
    add('CRM', 'crm-asked', 'Customers waiting for an answer', 15, (title) => <Count title={title} path="/activities?asked=true&state=open" to="/crm/requests" />)
    add('CRM', 'my-follow-ups', 'Your follow-ups', 20, (title) => <FollowUps title={title} path="/activities?owner=me&state=open&pageSize=6" everyone={false} empty="Nothing to do right now" />)
  }

  if (user.hrEnabled && hr) {
    if (hr.hr) {
      add('HR', 'hr-people', 'People working here', 15, (title) => <Count title={title} path="/hr/employees?status=current" to="/hr/people" />)
      add('HR', 'hr-corrections', 'Corrections to make', 15, (title) => <LoadedCount title={title} path="/hr/corrections" to="/hr/corrections" count={(rows: unknown[]) => rows.length} />)
      add('HR', 'hr-new', 'Newest people', 20, (title) => <People title={title} path="/hr/employees?sort=joined&dir=desc&filter=joinedISNOTEMPTY&pageSize=5" day="joinedOn" empty="Nobody has a joining date yet" />)
      add('HR', 'hr-probation', 'Probation ending next', 20, (title) => <People title={title} path={`/hr/employees?${query({ sort: 'probation', dir: 'asc', filter: `probationAFTER${inDays(-1)}`, pageSize: '5' })}`} day="probationEndsOn" empty="Nobody is on probation" />)
      add('HR', 'hr-payroll', 'Payroll', 20, (title) => <PayrollMonths title={title} />)
    }
    if (hr.hr || hr.team > 0) {
      add('HR', 'hr-away', 'Away in the next 7 days', 20, (title) => <Away title={title} />)
      add('HR', 'hr-openings', 'Openings', 20, (title) => <Openings title={title} />)
    }
    add('HR', 'hr-leave', 'Leave requests to answer', 15, (title) => <LoadedCount title={title} path="/hr/leave?state=pending" to="/hr/leave/team" count={(rows: LeaveRequest[]) => rows.filter((r) => r.yours).length} />)
    add('HR', 'hr-tasks', 'Joining and leaving tasks', 15, (title) => <LoadedCount title={title} path="/hr/tasks" to="/hr/tasks" count={(rows: ChecklistTask[]) => rows.length} />)
    add('HR', 'hr-task-list', 'Your joining and leaving tasks', 20, (title) => <HrTasks title={title} />)
    if (hr.number) {
      add('HR', 'leave-left', 'Leave left', 20, (title) => <LeaveLeft title={title} />)
      add('HR', 'time-off', 'Your time off', 20, (title) => <TimeOff title={title} />)
      add('HR', 'payslips', 'Payslips', 20, (title) => <PayslipsPanel title={title} />)
      add('HR', 'attendance', 'Your attendance this month', 20, (title) => <AttendancePanel title={title} />)
    }
  }

  const tickets = can(user, 'incidents', 'read') || can(user, 'requests', 'read')
  const mine = query({ status: OPEN_TICKETS, assignee: 'me' })
  const raised = query({ status: OPEN_TICKETS, requester: 'me' })
  if (staff) {
    add('Your work', 'my-open', 'Open tickets assigned to you', 15, (title) => <Count title={title} path={`/tickets?${mine}`} to={`/tickets?${mine}`} />)
    if (can(user, 'subtasks', 'read')) add('Your work', 'my-subtask-count', 'Your open subtasks', 15, (title) => <Count title={title} path="/subtasks?state=open&assignee=me" to="/subtasks?state=open&assignee=me" />)
  }
  if (user.roles.includes('approver')) add('Your work', 'my-approvals', 'Approvals waiting for you', 15, (title) => <LoadedCount title={title} path="/approvals" to="/approvals" count={(rows: unknown[]) => rows.length} />)
  if (tickets) add('Your work', 'my-raised', 'Open tickets you raised', 15, (title) => <Count title={title} path={`/tickets?${raised}`} to={`/tickets?${raised}`} />)
  if (staff) add('Your work', 'my-tickets', 'Assigned to you', 40, (title) => <Tickets title={title} filter={mine} empty="No open ticket is assigned to you" />)
  add('Your work', 'me', 'About you', 20, (title) => <AboutYou title={title} user={user} number={hr?.number ?? null} />)
  if (tickets) add('Your work', 'my-requests', 'Tickets you raised', 40, (title) => <Tickets title={title} filter={query({ requester: 'me' })} empty="You haven’t raised a ticket yet" />)
  if (usesDesk(user)) {
    if (staff && can(user, 'subtasks', 'read'))
      add('Your work', 'my-subtasks', 'Your subtasks', 20, (title) => (
        <Records<SubtaskListItem> title={title} path="/subtasks?state=open&assignee=me" row={(s) => ({ to: `/subtasks/${s.number}`, end: SUBTASK_STATUS_LABEL[s.status] })} empty="No open subtask is yours" />
      ))
    if (can(user, 'changes', 'read'))
      add('Your work', 'my-changes', 'Your changes', 20, (title) => (
        <Records<ChangeListItem> title={title} path="/changes?state=open&assignee=me" row={(c) => ({ to: `/changes/${c.number}`, end: <ChangeState status={c.status} /> })} empty="No open change is yours" />
      ))
    if (can(user, 'problems', 'read'))
      add('Your work', 'my-problems', 'Your problems', 20, (title) => (
        <Records<ProblemListItem> title={title} path="/problems?state=open&assignee=me" row={(p) => ({ to: `/problems/${p.number}`, end: <ProblemState status={p.status} /> })} empty="No open problem is yours" />
      ))
    if (can(user, 'assets', 'read')) add('Your work', 'my-assets', 'Your equipment', 20, (title) => <Equipment title={title} />)
  }
  return list
}

/* Service desk and personal. */

function Count({ title, path, to }: { title: string; path: string; to: string }) {
  return <LoadedStat title={title} to={to} load={useShared<Page<unknown>>(`${path}${path.includes('?') ? '&' : '?'}pageSize=1`)} value={(p) => p.total} />
}
function LoadedCount<T>({ title, path, to, count }: { title: string; path: string; to: string; count: (data: T) => number }) {
  return <LoadedStat title={title} to={to} load={useShared<T>(path)} value={count} />
}

function Tickets({ title, filter, empty }: { title: string; filter: string; empty: string }) {
  const load = useShared<Page<TicketListItem>>(`/tickets?${filter}&pageSize=6`)
  return (
    <WidgetPanel title={title} more={{ to: `/tickets?${filter}` }} load={load}>
      {(p) => <RowList rows={p.items.map((t) => ({ key: t.id, to: `/tickets/${t.number}`, number: t.number, title: t.title, end: <span className={`state ${t.status}`}>{STATUS_LABEL[t.status]}</span>, when: formatDate(t.createdAt) }))} empty={empty} />}
    </WidgetPanel>
  )
}

function Records<T extends { id: string; number: string; title: string }>({ title, path, row, empty }: { title: string; path: string; row: (record: T) => Pick<Row, 'to' | 'end'>; empty: string }) {
  const load = useShared<Page<T>>(`${path}&pageSize=5`)
  return (
    <WidgetPanel title={title} more={{ to: path }} load={load}>
      {(p) => <RowList rows={p.items.map((r) => ({ key: r.id, title: <>{r.title} <span className="muted">{r.number}</span></>, ...row(r) }))} empty={empty} />}
    </WidgetPanel>
  )
}

function Equipment({ title }: { title: string }) {
  const load = useShared<Page<AssetListItem>>('/assets?owner=me&pageSize=5')
  return (
    <WidgetPanel title={title} more={{ to: '/assets?owner=me' }} load={load}>
      {(p) => <RowList rows={p.items.map((a) => ({ key: a.id, to: `/assets/${encodeURIComponent(a.tag)}`, title: <>{a.name} <span className="muted">{a.tag}</span></>, end: <AssetState status={a.status} /> }))} empty="Nothing is in your name" />}
    </WidgetPanel>
  )
}

function AboutYou({ title, user, number }: { title: string; user: User; number: string | null }) {
  return (
    <article className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
      </div>
      <dl className="hr-facts">
        <Fact name="Name">{user.name}</Fact>
        <Fact name="Email">{user.email}</Fact>
        <Fact name="Roles">{user.roles.map((r) => ROLE_LABEL[r]).join(', ')}</Fact>
        {user.availability && <Fact name="Status">{AVAILABILITY_LABEL[user.availability]}</Fact>}
        {usesDesk(user) && can(user, 'groups', 'read') && <YourGroups id={user.id} />}
        {number && <YourJob number={number} />}
      </dl>
    </article>
  )
}
const Fact = ({ name, children }: { name: string; children: Widget['content'] }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
)
function YourGroups({ id }: { id: string }) {
  const { data } = useShared<Group[]>('/groups')
  const names = data?.filter((g) => g.members.some((m) => m.id === id)).map((g) => g.name)
  return names ? <Fact name="Groups">{names.join(', ') || 'None'}</Fact> : null
}
function YourJob({ number }: { number: string }) {
  const { data: e } = useShared<Employee>(`/hr/employees/${number}`)
  if (!e) return null
  return (
    <>
      <Fact name="Employee number">{e.number}</Fact>
      {e.jobTitle && <Fact name="Job">{e.jobTitle}</Fact>}
      {e.department && <Fact name="Department">{e.department.name}</Fact>}
      {e.manager && <Fact name="Manager">{e.manager.name}</Fact>}
      {e.joinedOn && <Fact name="Joined">{formatDay(e.joinedOn)}</Fact>}
    </>
  )
}

/* CRM. */

function Figures({ title, children }: { title: string; children: (figures: SalesFigures) => Widget['content'] }) {
  const load = useShared<SalesFigures>('/deals/figures')
  // The panels have a heading of their own.
  return load.data ? <>{children(load.data)}</> : <WidgetPanel title={title} load={load}>{() => null}</WidgetPanel>
}
function FollowUps({ title, path, everyone, empty }: { title: string; path: string; everyone: boolean; empty: string }) {
  const load = useShared<Page<CustomerActivity>>(path)
  return load.data ? <FollowUpsPanel title={title} page={load.data} everyone={everyone} empty={empty} /> : <WidgetPanel title={title} load={load}>{() => null}</WidgetPanel>
}
const openStages = (s: DealSummary) => s.stages.filter((stage) => stage.kind === 'open')
function OpenDeals({ title }: { title: string }) {
  return <LoadedStat title={title} to="/crm/deals" load={useShared<DealSummary>('/deals/summary?kind=open')} value={(s) => openStages(s).reduce((n, stage) => n + stage.count, 0)} />
}
function OpenWorth({ title }: { title: string }) {
  return <LoadedStat title={title} to="/crm/pipeline" load={useShared<DealSummary>('/deals/summary?kind=open')} value={(s) => money(openStages(s).reduce((n, stage) => n + Number(stage.value), 0), s.currency)} />
}
function ClosingNext({ title }: { title: string }) {
  const load = useShared<Page<Deal>>('/deals?kind=open&sort=close&pageSize=6')
  return (
    <WidgetPanel title={title} more={{ to: '/crm/deals' }} load={load}>
      {(p) => (
        <RowList
          rows={p.items.map((d) => ({
            key: d.id,
            to: `/crm/deals/${d.number}`,
            number: d.number,
            title: (
              <>
                {d.title}
                {d.company && <span className="muted"> for {d.company.name}</span>}
              </>
            ),
            end: d.value !== null ? money(d.value, d.currency) : undefined,
            when: <CloseDate deal={d} />,
          }))}
          empty="No open deals"
        />
      )}
    </WidgetPanel>
  )
}

/* HR. */

function People({ title, path, day, empty }: { title: string; path: string; day: 'joinedOn' | 'probationEndsOn'; empty: string }) {
  const load = useShared<Page<EmployeeListItem>>(path)
  return (
    <WidgetPanel title={title} more={{ to: '/hr/people', label: 'People' }} load={load}>
      {(p) => <RowList rows={p.items.map((e) => ({ key: e.number, to: `/hr/people/${e.number}`, title: <>{e.name} <span className="muted">{e.jobTitle}</span></>, end: e[day] ? formatDay(e[day]!) : undefined }))} empty={empty} />}
    </WidgetPanel>
  )
}
function Away({ title }: { title: string }) {
  const load = useShared<{ leave: (LeaveSpan & { id: string; employee: { number: string; name: string }; state: 'pending' | 'approved' })[] }>(`/hr/leave/calendar?from=${todayText()}&to=${inDays(6)}`)
  return (
    <WidgetPanel title={title} more={{ to: '/hr/leave/team', label: 'Calendar' }} load={load}>
      {(d) => <RowList rows={d.leave.filter((l) => l.state === 'approved').map((l) => ({ key: l.id, to: '/hr/leave/team', title: l.employee.name, end: spanText(l) }))} empty="Nobody is away" />}
    </WidgetPanel>
  )
}
function Openings({ title }: { title: string }) {
  const load = useShared<{ id: string; title: string; state: string; positions: number; active: number; hired: number }[]>('/hr/openings')
  return (
    <WidgetPanel title={title} more={{ to: '/hr/openings' }} load={load}>
      {(rows) => <RowList rows={rows.filter((o) => o.state === 'open').slice(0, 5).map((o) => ({ key: o.id, to: `/hr/openings/${o.id}`, title: <>{o.title} <span className="muted">{o.active} to decide about</span></>, end: `${o.hired} of ${o.positions} hired` }))} empty="No open positions" />}
    </WidgetPanel>
  )
}
function PayrollMonths({ title }: { title: string }) {
  const load = useShared<{ id: string; month: string; people: number; state: string }[]>('/hr/payroll/runs')
  return (
    <WidgetPanel title={title} more={{ to: '/hr/payroll' }} load={load}>
      {(rows) => <RowList rows={rows.slice(0, 4).map((r) => ({ key: r.id, to: `/hr/payroll/${r.id}`, title: <>{monthText(r.month)} <span className="muted">{r.people} {r.people === 1 ? 'person' : 'people'}</span></>, end: r.state === 'draft' ? 'Not finished' : 'Finished' }))} empty="No months yet" />}
    </WidgetPanel>
  )
}
function HrTasks({ title }: { title: string }) {
  const load = useShared<ChecklistTask[]>('/hr/tasks')
  return (
    <WidgetPanel title={title} more={{ to: '/hr/tasks' }} load={load}>
      {(rows) => <RowList rows={rows.slice(0, 5).map((t) => ({ key: t.id, to: '/hr/tasks', title: <>{t.title} <span className="muted">{t.employee.name}</span></>, end: formatDay(t.dueOn) }))} empty="Nothing to do for anyone joining or leaving" />}
    </WidgetPanel>
  )
}

/** Their place in HR; null where the workspace keeps no employee records. */
export const loadHrMe = (user: User) => (user.hrEnabled ? api<HrMe>('/hr/me').catch(() => null) : Promise.resolve(null))
