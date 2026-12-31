import { useContext, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../../api'
import type { FilterField } from '../../conditions'
import { EMPLOYEE_STATUS_LABEL, EmployeeState, formatDay, hrMeAt, TYPE_LABEL, type Department, type EmployeeListItem, type HrMe } from '../../hr'
import { useLoad } from '../../leave'
import type { Column } from '../../ListTable'
import { PortalContext } from '../../nav/addresses'
import { Link } from '../../nav/Link'
import { PagedList, type ListView } from '../../PagedList'
import { Loading } from '../../RecordParts'

const HR_VIEWS: ListView[] = [
  { label: 'Working here', query: { status: '' } },
  { label: 'Have left', query: { status: 'left' } },
  { label: 'All', query: { status: 'all' } },
]
const EVERYONE: ListView[] = [{ label: 'Everyone', query: {} }]

const none = (text: string) => <span className="muted">{text}</span>
const day = (key: string, label: string, of: (p: EmployeeListItem) => string | null | undefined, shown = false): Column<EmployeeListItem> => ({
  key,
  label,
  className: 'when',
  render: (p) => formatDay(of(p)) ?? none('Not set'),
  default: shown,
})

/** Keys match what the API sorts and filters on. */
const DIRECTORY: Column<EmployeeListItem>[] = [
  {
    key: 'name',
    label: 'Name',
    render: (p) => (
      <>
        <Link to={`/hr/people/${p.number}`}>{p.name}</Link>
        <span className="meta">{p.number}</span>
      </>
    ),
  },
  { key: 'number', label: 'Number', className: 'num', render: (p) => p.number, default: false },
  {
    key: 'job',
    label: 'Job',
    render: (p) => (
      <>
        {p.jobTitle || none('Not set')}
        {p.location && <span className="meta">{p.location}</span>}
      </>
    ),
  },
  { key: 'location', label: 'Location', render: (p) => p.location || none('Not set'), default: false },
  { key: 'department', label: 'Department', render: (p) => p.department?.name ?? none('None') },
  { key: 'manager', label: 'Manager', render: (p) => (p.manager ? <Link to={`/hr/people/${p.manager.number}`}>{p.manager.name}</Link> : none('None')) },
  {
    key: 'contact',
    label: 'Contact',
    sortable: false,
    render: (p) => (
      <>
        {p.workEmail ? <a href={`mailto:${p.workEmail}`}>{p.workEmail}</a> : !p.workPhone && none('Not set')}
        {p.workPhone && <span className="meta">{p.workPhone}</span>}
      </>
    ),
  },
  { key: 'email', label: 'Work email', render: (p) => (p.workEmail ? <a href={`mailto:${p.workEmail}`}>{p.workEmail}</a> : none('Not set')), default: false },
  { key: 'phone', label: 'Work phone', render: (p) => p.workPhone || none('Not set'), default: false },
]
/** Sent only to HR, and to managers for their own people. */
const EMPLOYMENT: Column<EmployeeListItem>[] = [
  { key: 'type', label: 'Employment type', render: (p) => p.type && TYPE_LABEL[p.type], default: false },
  day('joined', 'Joined', (p) => p.joinedOn, true),
  {
    key: 'status',
    label: 'Status',
    render: (p) => p.status && <EmployeeState status={p.status} joinedOn={p.joinedOn} />,
    text: (p) => (p.status ? EMPLOYEE_STATUS_LABEL[p.status] : ''),
  },
  day('probation', 'Probation ends', (p) => p.probationEndsOn),
  day('lastDay', 'Last day', (p) => p.lastWorkingDay),
]

const text = (key: string, label: string): FilterField => ({ key, label, kind: 'text' })
const choice = (key: string, label: string, labels: Record<string, string>): FilterField => ({ key, label, kind: 'choice', choices: Object.entries(labels).map(([value, l]) => ({ value, label: l })) })
const DIRECTORY_FILTERS = [
  text('name', 'Name'),
  text('number', 'Number'),
  text('job', 'Job'),
  text('location', 'Location'),
  text('department', 'Department'),
  text('manager', 'Manager'),
  text('email', 'Work email'),
  text('phone', 'Work phone'),
]
const EMPLOYMENT_FILTERS: FilterField[] = [
  choice('status', 'Status', EMPLOYEE_STATUS_LABEL),
  choice('type', 'Employment type', TYPE_LABEL),
  { key: 'joined', label: 'Joined', kind: 'day' },
  { key: 'probation', label: 'Probation ends', kind: 'day' },
  { key: 'lastDay', label: 'Last day', kind: 'day' },
]

/** The directory: who works here, for everyone inside. HR and managers see more columns, of their own people. */
export default function People() {
  const at = useContext(PortalContext)
  const { data, error } = useLoad<HrMe>('/hr/me')
  const me = data && hrMeAt(at, data)
  const [params] = useSearchParams()
  const [departments, setDepartments] = useState<Department[]>([])
  const team = params.get('scope') === 'team'
  const detailed = !!me?.hr || team

  useEffect(() => {
    api<Department[]>('/hr/departments')
      .then(setDepartments)
      .catch(() => {})
  }, [])

  // Who's asking decides the columns, so wait for it instead of swapping them on screen.
  if (!me && !error) return <Loading />
  return (
    <PagedList
      path="/hr/employees"
      // Apart, so columns chosen by someone who can't see employment details don't hide them from HR.
      list={detailed ? 'employees' : 'directory'}
      title="People"
      noun={['person', 'people']}
      views={me?.hr && !team ? HR_VIEWS : EVERYONE}
      placeholder="Search name, job, email or number"
      columns={detailed ? [...DIRECTORY, ...EMPLOYMENT] : DIRECTORY}
      filterFields={detailed ? [...DIRECTORY_FILTERS, ...EMPLOYMENT_FILTERS] : DIRECTORY_FILTERS}
      choices={(at, update) => (
        <>
          {!!me?.team && (
            // Someone else's employment details can't be filtered on, so a change of scope drops the filter.
            <select aria-label="Whose people" value={team ? 'team' : ''} onChange={(e) => update({ scope: e.target.value || 'all', status: '', filter: '', sort: '', dir: '' })}>
              <option value="">Everyone</option>
              <option value="team">My team ({me.team})</option>
            </select>
          )}
          {departments.length > 0 && (
            <select aria-label="Department" value={at.get('department') ?? ''} onChange={(e) => update({ department: e.target.value })}>
              <option value="">Every department</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}
        </>
      )}
      actions={
        me?.hr && (
          <>
            <Link className="button secondary" to="/hr/people/from-accounts">
              Add from accounts
            </Link>
            <Link className="button secondary" to="/hr/people/import">
              Import
            </Link>
            <Link className="button" to="/hr/people/new">
              Add employee
            </Link>
          </>
        )
      }
      related={[{ to: '/hr/people/chart', label: 'Organisation chart' }, ...(me?.number ? [{ to: '/hr/me', label: 'My details' }] : [])]}
      empty={
        params.size
          ? 'Nobody matches. Try another name or department.'
          : me?.hr
            ? 'Nobody has been added yet. Add an employee, or import a file with everyone in it.'
            : 'HR hasn’t added anyone yet.'
      }
    />
  )
}
