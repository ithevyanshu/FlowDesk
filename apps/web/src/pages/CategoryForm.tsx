import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, ApiError, can, type Category, type Group, type User } from '../api'
import { Notice, RecordHeader } from '../Record'
import { readCustom, useFields } from '../fields'
import { CustomInputs } from '../FieldInputs'
import { ErrorLine, Loading } from '../RecordParts'

/** One category: its name, the group new tickets go to, and whether the ticket form offers it. */
export default function CategoryForm({ me }: { me: User }) {
  const { id } = useParams()
  const isNew = !id
  const navigate = useNavigate()
  const writable = can(me, 'categories', 'write')
  const [category, setCategory] = useState<Category | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const rules = useFields('categories')

  useEffect(() => {
    if (can(me, 'groups', 'read')) api<Group[]>('/groups').then(setGroups).catch(() => {})
    if (!id) return
    api<Category[]>(writable ? '/categories?all=true' : '/categories')
      .then((all) => {
        const found = all.find((c) => c.id === id)
        if (found) setCategory(found)
        else setError('No such category.')
      })
      .catch(() => setError('Could not load the category'))
  }, [id, me, writable])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim() || null
    // A hidden field has no input: leave it out rather than clear it.
    const body = {
      name: text('name'),
      ...(rules.show('description') && { description: text('description') }),
      ...(rules.show('group') && { defaultGroupId: text('defaultGroupId') }),
      ...(isNew ? {} : { active: form.has('active') }),
      custom: readCustom(form, rules.custom),
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (isNew) {
        const created = await api<Category>('/categories', { body })
        navigate(`/categories/${created.id}`)
      } else {
        setCategory(await api<Category>(`/categories/${id}`, { method: 'PATCH', body }))
        setNotice('Saved.')
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the category')
    } finally {
      setBusy(false)
    }
  }

  if (!isNew && !category) {
    return (
      <section className="narrow">
        <RecordHeader back={{ to: '/categories', label: 'Categories' }} title="Category" />
        {error ? <ErrorLine>{error}</ErrorLine> : <Loading />}
      </section>
    )
  }

  return (
    <section className="narrow">
      <RecordHeader
        back={{ to: '/categories', label: 'Categories' }}
        title={isNew ? 'New category' : category!.name}
        related={[
          ...(can(me, 'groups', 'read') ? [{ to: '/groups', label: 'Groups' }] : []),
          ...(can(me, 'catalog', 'write') ? [{ to: '/catalog', label: 'Service catalog' }] : []),
        ]}
      />
      <form className="form" onSubmit={submit} key={`${category?.id ?? 'new'}:${groups.length}`}>
        <label>
          Name
          <input name="name" required minLength={2} maxLength={100} defaultValue={category?.name} disabled={!writable} />
        </label>
        {rules.show('description') && (
          <label>
            Description
            <textarea name="description" rows={2} maxLength={500} defaultValue={category?.description ?? ''} disabled={!writable} required={rules.required('description')} />
          </label>
        )}
        {rules.show('group') && (
          <label>
            New tickets go to
            <select name="defaultGroupId" defaultValue={category?.defaultGroupId ?? ''} disabled={!writable} required={rules.required('group')}>
              <option value="">Service desk triage (stays New)</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <CustomInputs fields={rules.custom} values={category?.custom} required={rules.required} disabled={!writable} />
        {category && (
          <label className="check">
            <input type="checkbox" name="active" defaultChecked={category.active} disabled={!writable} />
            Offer it on the ticket form
          </label>
        )}
        {category?.defaultGroupId && (
          <p className="small">
            <Link to={`/groups/${category.defaultGroupId}`}>Open {groups.find((g) => g.id === category.defaultGroupId)?.name ?? 'the group'}</Link>
          </p>
        )}
        <Notice error={error} notice={notice} />
        {writable && (
          <div className="actions">
            <Link className="button secondary" to="/categories">
              Cancel
            </Link>
            <button type="submit" disabled={busy}>
              {busy ? 'Saving…' : isNew ? 'Create category' : 'Save changes'}
            </button>
          </div>
        )}
      </form>
    </section>
  )
}
