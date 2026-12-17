import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, can, type Category, type Group, type User } from '../api'
import { RecordHeader } from '../Record'

/** Assignment groups: a list only. Each row opens the group, where its members are managed. */
export default function GroupsList({ me }: { me: User }) {
  const [groups, setGroups] = useState<Group[] | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [error, setError] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    api<Group[]>('/groups')
      .then(setGroups)
      .catch(() => setError('Could not load groups'))
    api<Category[]>('/categories').then(setCategories).catch(() => {})
  }, [])

  const needle = q.trim().toLowerCase()
  const shown = (groups ?? []).filter((g) => !needle || g.name.toLowerCase().includes(needle))

  return (
    <section>
      <RecordHeader
        title="Groups"
        meta={groups ? `${groups.length} ${groups.length === 1 ? 'group' : 'groups'}` : undefined}
        actions={
          can(me, 'groups', 'write') && (
            <Link className="button" to="/groups/new">
              New group
            </Link>
          )
        }
        related={[
          ...(can(me, 'users', 'read') ? [{ to: '/users', label: 'Users' }] : []),
          { to: '/categories', label: 'Categories and routing' },
        ]}
      />
      <div className="filters">
        <input type="search" aria-label="Search groups" placeholder="Search groups" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {error && <p className="error">{error}</p>}
      {groups === null && !error ? (
        <p className="muted">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="empty">No groups match.</p>
      ) : (
        <table className="tickets">
          <thead>
            <tr>
              <th>Group</th>
              <th>Manager</th>
              <th>Members</th>
              <th>Available now</th>
              <th>Categories routed here</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => {
              const active = g.members.filter((m) => m.active)
              const free = active.filter((m) => (m.availability ?? 'available') === 'available').length
              const routed = categories.filter((c) => c.defaultGroupId === g.id)
              return (
                <tr key={g.id}>
                  <td>
                    <Link to={`/groups/${g.id}`}>{g.name}</Link>
                    {g.description && <span className="meta">{g.description}</span>}
                  </td>
                  <td>{g.manager ? <Link to={`/users/${g.manager.id}`}>{g.manager.name}</Link> : <span className="muted">None</span>}</td>
                  <td>{active.length || <span className="warn">None</span>}</td>
                  <td>
                    {active.length ? (
                      <span className="avail-count">
                        <span className={`avail-dot ${free ? 'available' : 'offline'}`} aria-hidden="true" />
                        {free} of {active.length}
                      </span>
                    ) : (
                      <span className="muted">–</span>
                    )}
                  </td>
                  <td>{routed.length ? routed.map((c) => c.name).join(', ') : <span className="muted">None</span>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}
