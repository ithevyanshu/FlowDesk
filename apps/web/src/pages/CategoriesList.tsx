import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, can, type Category, type Group, type User } from '../api'
import { ListTable, type Column } from '../ListTable'
import { RecordHeader } from '../Record'
import { ExportButton } from '../ExportButton'
import { customColumns, useFields } from '../fields'
import { ErrorLine, Loading } from '../RecordParts'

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

  const added = useFields('categories').info
  const columns: Column<Category>[] = [
    {
      key: 'name',
      label: 'Category',
      render: (c) => (
        <>
          <Link to={`/categories/${c.id}`}>{c.name}</Link>
          {c.description && <span className="meta">{c.description}</span>}
        </>
      ),
    },
    {
      key: 'group',
      label: 'New tickets go to',
      render: (c) => {
        const group = groups.find((g) => g.id === c.defaultGroupId)
        return group ? <Link to={`/groups/${group.id}`}>{group.name}</Link> : <span className="muted">Service desk triage (stays New)</span>
      },
    },
    { key: 'active', label: 'On the ticket form', render: (c) => (c.active ? 'Shown' : <span className="muted">Hidden</span>) },
    ...customColumns<Category>(added),
  ]

  return (
    <section>
      <RecordHeader
        title="Categories and routing"
        meta="New tickets go to the group set for their category; a request goes to its catalog item's group."
        actions={
          <>
            <ExportButton table="categories" />
            {can(me, 'categories', 'create') && (
            <Link className="button" to="/categories/new">
              New category
            </Link>
            )}
          </>
        }
        related={[
          ...(can(me, 'groups', 'read') ? [{ to: '/groups', label: 'Groups' }] : []),
          ...(can(me, 'catalog', 'write') ? [{ to: '/catalog', label: 'Service catalog' }] : []),
        ]}
      />
      <ErrorLine>{error}</ErrorLine>
      {categories === null && !error ? (
        <Loading />
      ) : (
        <ListTable list="categories" columns={columns} rows={categories ?? []} rowKey={(c) => c.id} rowClassName={(c) => (c.active ? undefined : 'inactive')} />
      )}
    </section>
  )
}
