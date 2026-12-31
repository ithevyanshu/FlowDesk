import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useOpenSysId } from '../search'
import { api, AVAILABILITY_LABEL, can, ROLE_LABEL, ROLES, type Group, type Role, type User } from '../api'
import { ListTable, type Column } from '../ListTable'
import { Avatar } from '../TopBar'
import { RecordHeader } from '../Record'
import { ExportButton } from '../ExportButton'
import { customColumns, useFields } from '../fields'
import { ErrorLine, Loading } from '../RecordParts'

export type Person = User & { active: boolean; custom?: Record<string, unknown>; /** Their employee record, as far as the directory shows it. */ employee?: { number: string; name: string } | null; /** The contact a customer's account belongs to. */ contactId?: string | null }

/** The user directory: a list only. Each row opens the person's own page. */
export default function UsersList({ me }: { me: User }) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [error, setError] = useState('')
  // The global search's "more" link brings its words along.
  const [params] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const openSysId = useOpenSysId()
  const [role, setRole] = useState<'' | Role>('')
  const [show, setShow] = useState<'active' | 'inactive' | 'all'>('active')

  useEffect(() => {
    api<Person[]>('/users')
      .then(setPeople)
      .catch(() => setError('Could not load users'))
    if (can(me, 'groups', 'read')) api<Group[]>('/groups').then(setGroups).catch(() => {})
  }, [me])

  const groupsOf = useMemo(() => {
    const m = new Map<string, Group[]>()
    for (const g of groups) for (const p of g.members) m.set(p.id, [...(m.get(p.id) ?? []), g])
    return m
  }, [groups])

  const needle = q.trim().toLowerCase()
  const shown = (people ?? []).filter(
    (p) =>
      (show === 'all' || (show === 'active') === p.active) &&
      (!role || p.roles.includes(role)) &&
      (!needle || p.name.toLowerCase().includes(needle) || p.email.toLowerCase().includes(needle)),
  )

  const added = useFields('users').info
  const columns: Column<Person>[] = [
    {
      key: 'name',
      label: 'Name',
      render: (p) => (
        <Link to={`/users/${p.id}`} className="person">
          <Avatar name={p.name} availability={p.active ? p.availability : undefined} />
          <span>
            {p.name}
            {p.id === me.id && <span className="muted"> (you)</span>}
          </span>
        </Link>
      ),
    },
    { key: 'email', label: 'Email', render: (p) => p.email },
    ...(me.hrEnabled ? [{ key: 'employee', label: 'Employee record', render: (p: Person) => (p.employee ? <Link to={`/people/${p.employee.number}`}>{p.employee.number}</Link> : <span className="muted">None</span>) }] : []),
    { key: 'roles', label: 'Roles', render: (p) => p.roles.map((r) => ROLE_LABEL[r]).join(', ') },
    {
      key: 'groups',
      label: 'Groups',
      render: (p) =>
        (groupsOf.get(p.id) ?? []).map((g, i) => (
          <span key={g.id}>
            {i > 0 && ', '}
            <Link to={`/groups/${g.id}`}>{g.name}</Link>
          </span>
        )),
    },
    {
      key: 'status',
      label: 'Status',
      render: (p) =>
        p.active ? <span className="muted">{AVAILABILITY_LABEL[p.availability ?? 'available']}</span> : <span className="state inactive">Inactive</span>,
    },
    ...customColumns<Person>(added),
  ]

  return (
    <section>
      <RecordHeader
        title="Users"
        meta={people ? `${shown.length} of ${people.length}` : undefined}
        actions={
          <>
            {me.roles.includes('admin') && <ExportButton table="users" />}
            {can(me, 'users', 'create') && (
            <>
              <Link className="button secondary" to="/users/import">
                Import from a file
              </Link>
              <Link className="button" to="/users/new">
                New user
              </Link>
            </>
            )}
          </>
        }
        related={[
          ...(can(me, 'groups', 'read') ? [{ to: '/groups', label: 'Groups' }] : []),
          ...(me.roles.includes('admin') ? [{ to: '/acl', label: 'Access control' }] : []),
        ]}
      />
      <div className="filters">
        <input type="search" aria-label="Search by name or email" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void openSysId(q)} />
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as '' | Role)}>
          <option value="">All roles</option>
          {[...ROLES, 'customer' as const].map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
        <div className="tabs" role="tablist" aria-label="Show">
          {(['active', 'inactive', 'all'] as const).map((s) => (
            <button key={s} role="tab" aria-selected={show === s} className={show === s ? 'tab active' : 'tab'} onClick={() => setShow(s)}>
              {s === 'active' ? 'Active' : s === 'inactive' ? 'Inactive' : 'All'}
            </button>
          ))}
        </div>
      </div>
      <ErrorLine>{error}</ErrorLine>
      {people === null && !error ? (
        <Loading />
      ) : (
        <ListTable list="users" columns={columns} rows={shown} rowKey={(p) => p.id} empty="No users match" rowClassName={(p) => (p.active ? undefined : 'inactive')} />
      )}
    </section>
  )
}
