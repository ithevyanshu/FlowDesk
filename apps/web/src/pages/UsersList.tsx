import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { api, AVAILABILITY_LABEL, can, ROLE_LABEL, ROLES, type Group, type Role, type User } from '../api'
import { Avatar } from '../TopBar'
import { RecordHeader } from '../Record'

export type Person = User & { active: boolean }

/** The user directory: a list only. Each row opens the person's own page. */
export default function UsersList({ me }: { me: User }) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [role, setRole] = useState<'' | Role>('')
  const [show, setShow] = useState<'active' | 'inactive' | 'all'>('active')
  const writable = can(me, 'users', 'write')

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

  return (
    <section>
      <RecordHeader
        title="Users"
        meta={people ? `${shown.length} of ${people.length}` : undefined}
        actions={
          writable && (
            <>
              <Link className="button secondary" to="/users/import">
                Import from a file
              </Link>
              <Link className="button" to="/users/new">
                New user
              </Link>
            </>
          )
        }
        related={[
          ...(can(me, 'groups', 'read') ? [{ to: '/groups', label: 'Groups' }] : []),
          ...(me.roles.includes('admin') ? [{ to: '/access', label: 'Access by role' }] : []),
        ]}
      />
      <div className="filters">
        <input type="search" aria-label="Search by name or email" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as '' | Role)}>
          <option value="">All roles</option>
          {ROLES.map((r) => (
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
      {error && <p className="error">{error}</p>}
      {people === null && !error ? (
        <p className="muted">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="empty">No users match.</p>
      ) : (
        <table className="tickets">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Roles</th>
              <th>Groups</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} className={p.active ? undefined : 'inactive'}>
                <td>
                  <Link to={`/users/${p.id}`} className="person">
                    <Avatar name={p.name} availability={p.active ? p.availability : undefined} />
                    <span>
                      {p.name}
                      {p.id === me.id && <span className="muted"> (you)</span>}
                    </span>
                  </Link>
                </td>
                <td>{p.email}</td>
                <td>{p.roles.map((r) => ROLE_LABEL[r]).join(', ')}</td>
                <td>
                  {(groupsOf.get(p.id) ?? []).map((g, i) => (
                    <span key={g.id}>
                      {i > 0 && ', '}
                      <Link to={`/groups/${g.id}`}>{g.name}</Link>
                    </span>
                  ))}
                </td>
                <td>
                  {p.active ? (
                    <span className="muted">{AVAILABILITY_LABEL[p.availability ?? 'available']}</span>
                  ) : (
                    <span className="state inactive">Inactive</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
