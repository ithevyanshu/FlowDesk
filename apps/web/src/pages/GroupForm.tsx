import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, ApiError, AVAILABILITY_LABEL, can, type Category, type Group, isStaffRoles, joinsGroups, type User } from '../api'
import { Avatar } from '../TopBar'
import { Notice, RecordHeader } from '../Record'
import { readCustom, useFields } from '../fields'
import { CustomInputs } from '../FieldInputs'
import type { Person } from './UsersList'
import { ErrorLine, Loading } from '../RecordParts'

/** One group: its details (/groups/new, /groups/:id) and, once it exists, its members. */
export default function GroupForm({ me }: { me: User }) {
  const { id } = useParams()
  const isNew = !id
  const navigate = useNavigate()
  const [group, setGroup] = useState<Group | null>(null)
  const [people, setPeople] = useState<Person[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [pick, setPick] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const writable = can(me, 'groups', 'write')
  const rules = useFields('groups')

  useEffect(() => {
    if (can(me, 'users', 'read')) api<Person[]>('/users').then(setPeople).catch(() => {})
    api<Category[]>('/categories').then(setCategories).catch(() => {})
  }, [me])

  useEffect(() => {
    if (!id) return
    api<Group[]>('/groups')
      .then((all) => {
        const found = all.find((g) => g.id === id)
        if (found) setGroup(found)
        else setError('No such group.')
      })
      .catch(() => setError('Could not load the group'))
  }, [id, version])

  const staff = people.filter((p) => p.active && isStaffRoles(p.roles))
  const memberIds = new Set(group?.members.map((m) => m.id))
  const candidates = people.filter((p) => p.active && joinsGroups(p.roles) && !memberIds.has(p.id))

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim() || null
    // A hidden field has no input: leave it out rather than clear it.
    const body = {
      name: text('name'),
      ...(rules.show('description') && { description: text('description') }),
      ...(rules.show('email') && { email: text('email') }),
      ...(rules.show('manager') && { managerId: text('managerId') }),
      triage: form.has('triage'),
      custom: readCustom(form, rules.custom),
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (isNew) {
        const created = await api<Group>('/groups', { body })
        navigate(`/groups/${created.id}`)
      } else {
        await api(`/groups/${id}`, { method: 'PATCH', body })
        setVersion((v) => v + 1)
        setNotice('Saved.')
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the group')
    } finally {
      setBusy(false)
    }
  }

  async function members(method: 'PUT' | 'DELETE', userId: string, name: string) {
    setError('')
    setNotice('')
    try {
      await api(`/groups/${id}/members/${userId}`, { method })
      setPick('')
      setVersion((v) => v + 1)
      setNotice(method === 'PUT' ? `Added ${name}.` : `Removed ${name}.`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not change the members')
    }
  }

  if (!isNew && !group) {
    return (
      <section className="narrow">
        <RecordHeader back={{ to: '/groups', label: 'Groups' }} title="Group" />
        {error ? <ErrorLine>{error}</ErrorLine> : <Loading />}
      </section>
    )
  }

  const routed = group ? categories.filter((c) => c.defaultGroupId === group.id) : []

  return (
    <section className="record">
      <RecordHeader
        back={{ to: '/groups', label: 'Groups' }}
        title={isNew ? 'New group' : group!.name}
        meta={group ? `${group.members.length} ${group.members.length === 1 ? 'member' : 'members'}` : undefined}
        related={
          group
            ? [
                { to: `/tickets?${new URLSearchParams({ group: group.id })}`, label: 'Open tickets in this group' },
                { to: `/tickets?${new URLSearchParams({ group: group.id, assignee: 'none' })}`, label: 'Unassigned' },
                { to: '/categories', label: 'Categories and routing' },
                ...(can(me, 'users', 'read') ? [{ to: '/users', label: 'Users' }] : []),
              ]
            : [{ to: '/categories', label: 'Categories and routing' }]
        }
      />
      <div className="record-grid">
        <form className="form" onSubmit={submit} key={`${group?.id ?? 'new'}:${staff.length}`}>
          <h2 className="form-title">Details</h2>
          <label>
            Name
            <input name="name" required minLength={2} maxLength={100} defaultValue={group?.name} disabled={!writable} />
          </label>
          {rules.show('description') && (
            <label>
              Description
              <textarea name="description" rows={2} maxLength={500} defaultValue={group?.description ?? ''} disabled={!writable} required={rules.required('description')} />
            </label>
          )}
          {rules.show('email') && (
            <label>
              Team email
              <input name="email" type="email" defaultValue={group?.email ?? ''} disabled={!writable} required={rules.required('email')} />
            </label>
          )}
          <label hidden={!rules.show('manager')}>
            Manager
            <select name="managerId" defaultValue={group?.manager?.id ?? ''} disabled={!writable} required={rules.required('manager') && rules.show('manager')}>
              <option value="">None</option>
              {staff.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <span className="hint">Gets SLA escalations for this group’s tickets.</span>
          </label>
          <label className="check">
            <input type="checkbox" name="triage" defaultChecked={group?.triage} disabled={!writable} /> Sorts new tickets
          </label>
          <p className="hint">This group is emailed about tickets that no category or catalog item sends to a group. One group does this: ticking it here takes it off the other.</p>
          <CustomInputs fields={rules.custom} values={group?.custom} required={rules.required} disabled={!writable} />
          <Notice error={isNew || !group ? error : undefined} />
          {writable && (
            <div className="actions">
              <Link className="button secondary" to="/groups">
                Cancel
              </Link>
              <button type="submit" disabled={busy}>
                {busy ? 'Saving…' : isNew ? 'Create group' : 'Save changes'}
              </button>
            </div>
          )}
        </form>

        {group && (
          <div className="record-side">
            <div className="panel">
              <div className="panel-head">
                <h2>Members</h2>
              </div>
              <Notice error={error} notice={notice} />
              {group.members.length ? (
                <ul className="members">
                  {group.members.map((m) => (
                    <li key={m.id} className={m.active ? undefined : 'inactive'}>
                      <Link to={`/users/${m.id}`} className="person">
                        <Avatar name={m.name} availability={m.active ? m.availability : undefined} />
                        <span>
                          {m.name}
                          <span className="muted small-inline">{m.active ? AVAILABILITY_LABEL[m.availability ?? 'available'] : 'Inactive'}</span>
                        </span>
                      </Link>
                      {writable && (
                        <button className="link" aria-label={`Remove ${m.name} from ${group.name}`} onClick={() => members('DELETE', m.id, m.name)}>
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">No members yet, so tickets routed here wait unassigned.</p>
              )}
              {writable && (
                <div className="add-member">
                  <select aria-label={`Add a member to ${group.name}`} value={pick} onChange={(e) => setPick(e.target.value)}>
                    <option value="">{candidates.length ? 'Choose someone' : 'Everyone eligible is already a member'}</option>
                    {candidates.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    className="secondary"
                    disabled={!pick}
                    onClick={() => {
                      const p = candidates.find((c) => c.id === pick)
                      if (p) members('PUT', p.id, p.name)
                    }}
                  >
                    Add member
                  </button>
                </div>
              )}
              {writable && can(me, 'users', 'write') && (
                <p className="small muted">
                  Someone missing? <Link to="/users/new">Create a user</Link> with the agent role first.
                </p>
              )}
            </div>
            <div className="panel">
              <h2>Categories routed here</h2>
              {routed.length ? (
                <ul className="link-list">
                  {routed.map((c) => (
                    <li key={c.id}>
                      <Link to={`/categories/${c.id}`}>{c.name}</Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">None. New tickets reach this group only through a catalog item or by reassignment.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
