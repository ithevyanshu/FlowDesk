import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, can, type Category, type Group, type User } from '../api'
import { RecordHeader } from '../Record'

/** Categories and where each sends new tickets: a list only; each row opens its form. */
export default function CategoriesList({ me }: { me: User }) {
  const writable = can(me, 'categories', 'write')
  const [categories, setCategories] = useState<Category[] | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    api<Category[]>(writable ? '/categories?all=true' : '/categories')
      .then(setCategories)
      .catch(() => setError('Could not load categories'))
    if (can(me, 'groups', 'read')) api<Group[]>('/groups').then(setGroups).catch(() => {})
  }, [me, writable])

  return (
    <section>
      <RecordHeader
        title="Categories and routing"
        meta="New tickets go to the group set for their category; a request goes to its catalog item's group."
        actions={
          writable && (
            <Link className="button" to="/categories/new">
              New category
            </Link>
          )
        }
        related={[
          ...(can(me, 'groups', 'read') ? [{ to: '/groups', label: 'Groups' }] : []),
          ...(can(me, 'catalog', 'write') ? [{ to: '/catalog', label: 'Service catalog' }] : []),
        ]}
      />
      {error && <p className="error">{error}</p>}
      {categories === null && !error ? (
        <p className="muted">Loading…</p>
      ) : (
        <table className="tickets">
          <thead>
            <tr>
              <th>Category</th>
              <th>New tickets go to</th>
              <th>On the ticket form</th>
            </tr>
          </thead>
          <tbody>
            {(categories ?? []).map((c) => {
              const group = groups.find((g) => g.id === c.defaultGroupId)
              return (
                <tr key={c.id} className={c.active ? undefined : 'inactive'}>
                  <td>
                    <Link to={`/categories/${c.id}`}>{c.name}</Link>
                    {c.description && <span className="meta">{c.description}</span>}
                  </td>
                  <td>{group ? <Link to={`/groups/${group.id}`}>{group.name}</Link> : <span className="muted">Service desk triage (stays New)</span>}</td>
                  <td>{c.active ? 'Shown' : <span className="muted">Hidden</span>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}
