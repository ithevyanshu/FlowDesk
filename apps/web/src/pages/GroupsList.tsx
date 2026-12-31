import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useOpenSysId } from '../search'
import { api, can, type Category, type Group, type User } from '../api'
import { ListTable, type Column } from '../ListTable'
import { RecordHeader } from '../Record'
import { ExportButton } from '../ExportButton'
import { customColumns, useFields } from '../fields'
import { ErrorLine, Loading } from '../RecordParts'

/** Assignment groups: a list only. Each row opens the group, where its members are managed. */
export default function GroupsList({ me }: { me: User }) {
  const [groups, setGroups] = useState<Group[] | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [error, setError] = useState('')
  // The global search's "more" link brings its words along.
  const [params] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const openSysId = useOpenSysId()

  useEffect(() => {
    api<Group[]>('/groups')
      .then(setGroups)
      .catch(() => setError('Could not load groups'))
    api<Category[]>('/categories').then(setCategories).catch(() => {})
  }, [])

  const needle = q.trim().toLowerCase()
  const shown = (groups ?? []).filter((g) => !needle || g.name.toLowerCase().includes(needle))

  const activeOf = (g: Group) => g.members.filter((m) => m.active)
  const added = useFields('groups').info
  const columns: Column<Group>[] = [
    {
      key: 'name',
      label: 'Group',
      render: (g) => (
        <>
          <Link to={`/groups/${g.id}`}>{g.name}</Link>
          {g.description && <span className="meta">{g.description}</span>}
          {g.triage && <span className="meta">Sorts new tickets</span>}
        </>
      ),
    },
    { key: 'manager', label: 'Manager', render: (g) => (g.manager ? <Link to={`/users/${g.manager.id}`}>{g.manager.name}</Link> : <span className="muted">None</span>) },
    { key: 'members', label: 'Members', render: (g) => activeOf(g).length || <span className="warn">None</span> },
    {
      key: 'available',
      label: 'Available now',
      render: (g) => {
        const active = activeOf(g)
        const free = active.filter((m) => (m.availability ?? 'available') === 'available').length
        return active.length ? (
          <span className="avail-count">
            <span className={`avail-dot ${free ? 'available' : 'offline'}`} aria-hidden="true" />
            {free} of {active.length}
          </span>
        ) : (
          <span className="muted">None</span>
        )
      },
    },
    {
      key: 'categories',
      label: 'Categories routed here',
      render: (g) => {
        const routed = categories.filter((c) => c.defaultGroupId === g.id)
        return routed.length ? routed.map((c) => c.name).join(', ') : <span className="muted">None</span>
      },
    },
    { key: 'email', label: 'Team email', render: (g) => g.email ?? <span className="muted">None</span>, default: false },
    ...customColumns<Group>(added),
  ]

  return (
    <section>
      <RecordHeader
        title="Groups"
        meta={groups ? `${groups.length} ${groups.length === 1 ? 'group' : 'groups'}` : undefined}
        actions={
          <>
            <ExportButton table="groups" />
            {can(me, 'groups', 'create') && (
            <Link className="button" to="/groups/new">
              New group
            </Link>
            )}
          </>
        }
        related={[
          ...(can(me, 'users', 'read') ? [{ to: '/users', label: 'Users' }] : []),
          { to: '/categories', label: 'Categories and routing' },
        ]}
      />
      <div className="filters">
        <input type="search" aria-label="Search groups" placeholder="Search groups" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void openSysId(q)} />
      </div>
      <ErrorLine>{error}</ErrorLine>
      {groups === null && !error ? (
        <Loading />
      ) : (
        <ListTable list="groups" columns={columns} rows={shown} rowKey={(g) => g.id} empty="No groups match" />
      )}
    </section>
  )
}
