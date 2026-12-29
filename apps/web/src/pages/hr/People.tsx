import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, type Page } from '../../api'
import { EmployeeState, formatDay, useHrMe, type Department, type EmployeeListItem } from '../../hr'
import { RecordHeader } from '../../Record'

const HR_VIEWS = [
  { label: 'Working here', status: '' },
  { label: 'Have left', status: 'left' },
  { label: 'All', status: 'all' },
]

/** The directory: who works here, for everyone inside. HR and managers see more columns, of their own people. */
export default function People() {
  const me = useHrMe()
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<Page<EmployeeListItem> | null>(null)
  const [departments, setDepartments] = useState<Department[]>([])
  const [error, setError] = useState('')
  const search = params.toString()
  const page = Number(params.get('page') ?? 1)
  const team = params.get('scope') === 'team'

  useEffect(() => {
    let current = true
    api<Page<EmployeeListItem>>(`/hr/employees?${search}`)
      .then((d) => current && (setError(''), setData(d)))
      .catch(() => current && setError('Could not load the people here.'))
    return () => {
      current = false
    }
  }, [search])
  useEffect(() => {
    api<Department[]>('/hr/departments')
      .then(setDepartments)
      .catch(() => {})
  }, [])

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    if (!('page' in changes)) next.delete('page')
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next)
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const detailed = !!data?.items.some((p) => p.status)

  return (
    <section>
      <RecordHeader
        title="People"
        meta={data ? `${data.total} ${data.total === 1 ? 'person' : 'people'} in this view` : undefined}
        actions={
          me?.hr && (
            <>
              <Link className="button secondary" to="/people/import">
                Import
              </Link>
              <Link className="button" to="/people/new">
                Add employee
              </Link>
            </>
          )
        }
        related={[
          { to: '/people/chart', label: 'Organisation chart' },
          ...(me?.number
            ? [
                { to: '/people/me', label: 'My details' },
                { to: '/people/leave', label: 'My leave' },
                { to: '/people/attendance', label: 'My attendance' },
                { to: '/people/payslips', label: 'My payslips' },
                { to: '/people/interviews', label: 'My interviews' },
              ]
            : []),
          ...(me?.number || me?.hr ? [{ to: '/people/reviews', label: 'Reviews' }] : []),
          { to: '/people/leave/team', label: me?.hr || me?.team ? 'Leave requests' : 'Leave calendar' },
          ...(me?.hr || me?.team
            ? [
                { to: '/people/attendance/team', label: 'Team attendance' },
                { to: '/people/openings', label: 'Openings' },
              ]
            : []),
          { to: '/people/tasks', label: 'Tasks' },
        ]}
      />
      {/* The portal has no side menu, so this is the only way there for HR without a desk role. */}
      {me?.hr && (
        <nav className="related" aria-label="HR work">
          <span className="related-label">HR</span>
          <Link to="/people/corrections">{me.openCorrections ? `Corrections to make (${me.openCorrections})` : 'Corrections'}</Link>
          <Link to="/people/checklists">Checklists</Link>
          <Link to="/people/payroll">Payroll</Link>
          <Link to="/people/payroll/inputs">Payroll file</Link>
          <Link to="/people/reviews/rounds">Review rounds</Link>
          <Link to="/people/leave/report">Leave report</Link>
          <Link to="/people/leave/setup">Leave setup</Link>
          <Link to="/people/attendance/setup">Attendance setup</Link>
          <Link to="/people/payroll/setup">Payroll setup</Link>
          <Link to="/people/setup">HR setup</Link>
        </nav>
      )}
      <div className="filters">
        {me?.hr && !team && (
          <div className="tabs" role="group" aria-label="Who to show">
            {HR_VIEWS.map((v) => (
              <button key={v.label} type="button" aria-pressed={(params.get('status') ?? '') === v.status} className={(params.get('status') ?? '') === v.status ? 'tab active' : 'tab'} onClick={() => update({ status: v.status })}>
                {v.label}
              </button>
            ))}
          </div>
        )}
        {!!me?.team && (
          <select aria-label="Whose people" value={team ? 'team' : ''} onChange={(e) => update({ scope: e.target.value, status: '' })}>
            <option value="">Everyone</option>
            <option value="team">My team ({me.team})</option>
          </select>
        )}
        {departments.length > 0 && (
          <select aria-label="Department" value={params.get('department') ?? ''} onChange={(e) => update({ department: e.target.value })}>
            <option value="">Every department</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}
        <input type="search" aria-label="Search people" placeholder="Search name, job, email or number" defaultValue={params.get('q') ?? ''} onKeyDown={(e) => e.key === 'Enter' && update({ q: e.currentTarget.value.trim() })} />
      </div>
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && data.items.length === 0 && <p className="empty">{search ? 'Nobody matches. Try another name or department.' : me?.hr ? 'Nobody has been added yet. Add an employee, or import a file with everyone in it.' : 'HR hasn’t added anyone yet.'}</p>}
      {data && data.items.length > 0 && (
        <div className="table-scroll">
          <table className="tickets people-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Job</th>
                <th>Department</th>
                <th>Manager</th>
                <th>Contact</th>
                {detailed && <th>Joined</th>}
                {detailed && <th>Status</th>}
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link to={`/people/${p.number}`}>{p.name}</Link>
                    <span className="meta">{p.number}</span>
                  </td>
                  <td>
                    {p.jobTitle || <span className="muted">Not set</span>}
                    {p.location && <span className="meta">{p.location}</span>}
                  </td>
                  <td>{p.department?.name ?? <span className="muted">None</span>}</td>
                  <td>{p.manager ? <Link to={`/people/${p.manager.number}`}>{p.manager.name}</Link> : <span className="muted">None</span>}</td>
                  <td>
                    {p.workEmail ? <a href={`mailto:${p.workEmail}`}>{p.workEmail}</a> : !p.workPhone && <span className="muted">Not set</span>}
                    {p.workPhone && <span className="meta">{p.workPhone}</span>}
                  </td>
                  {detailed && <td className="date">{formatDay(p.joinedOn) ?? <span className="muted">Not set</span>}</td>}
                  {detailed && <td>{p.status && <EmployeeState status={p.status} joinedOn={p.joinedOn} />}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="pager">
          <button className="secondary" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
            Previous
          </button>
          <span>
            Page {page} of {pages}
          </span>
          <button className="secondary" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })}>
            Next
          </button>
        </div>
      )}
    </section>
  )
}
