import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, isStaffRoles, type Category, type Group, type User } from '../api'

type Person = User & { active: boolean }

/** Admin: assignment groups, their members, and which group each category routes to. */
export default function Routing() {
  const [groups, setGroups] = useState<Group[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [staff, setStaff] = useState<Person[]>([])
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = () => setVersion((v) => v + 1)

  useEffect(() => {
    Promise.all([api<Group[]>('/groups'), api<Category[]>('/categories?all=true'), api<Person[]>('/users')])
      .then(([g, c, u]) => {
        setGroups(g)
        setCategories(c)
        setStaff(u.filter((p) => p.active && isStaffRoles(p.roles)))
      })
      .catch(() => setError('Could not load groups and categories'))
  }, [version])

  async function call(path: string, method: string, body?: unknown) {
    setError('')
    try {
      await api(path, { method, body })
      reload()
      return true
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the change')
      return false
    }
  }

  async function addGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const name = String(new FormData(form).get('name') ?? '').trim()
    if (await call('/groups', 'POST', { name })) form.reset()
  }

  async function addCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const ok = await call('/categories', 'POST', {
      name: String(data.get('name') ?? '').trim(),
      defaultGroupId: String(data.get('defaultGroupId') ?? '') || null,
    })
    if (ok) form.reset()
  }

  return (
    <section className="routing">
      <h1>Groups and routing</h1>
      <p className="lede">
        New tickets go to the group set for their category, or for a request, the catalog item's group. Agents can only be assigned
        tickets of groups they belong to.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      <h2>Category routing</h2>
      <table className="tickets admin">
        <thead>
          <tr>
            <th>Category</th>
            <th>New tickets go to</th>
            <th>On the ticket form</th>
          </tr>
        </thead>
        <tbody>
          {categories.map((c) => (
            <tr key={c.id} className={c.active ? undefined : 'inactive'}>
              <td>{c.name}</td>
              <td>
                <select
                  aria-label={`Group for ${c.name}`}
                  value={c.defaultGroupId ?? ''}
                  onChange={(e) => call(`/categories/${c.id}`, 'PATCH', { defaultGroupId: e.target.value || null })}
                >
                  <option value="">Service desk triage (stays New)</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <label className="check">
                  <input type="checkbox" checked={c.active} onChange={(e) => call(`/categories/${c.id}`, 'PATCH', { active: e.target.checked })} />
                  {c.active ? 'Shown' : 'Hidden'}
                </label>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="inline-add" onSubmit={addCategory}>
        <input name="name" required minLength={2} maxLength={100} placeholder="New category name" aria-label="New category name" />
        <select name="defaultGroupId" aria-label="Group for the new category" defaultValue="">
          <option value="">Service desk triage</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <button type="submit" className="secondary">
          Add category
        </button>
      </form>

      <h2>Assignment groups</h2>
      <div className="groups">
        {groups.map((g) => (
          <GroupCard key={g.id} group={g} staff={staff} call={call} />
        ))}
      </div>
      <form className="inline-add" onSubmit={addGroup}>
        <input name="name" required minLength={2} maxLength={100} placeholder="New group name" aria-label="New group name" />
        <button type="submit" className="secondary">
          Add group
        </button>
      </form>
    </section>
  )
}

function GroupCard({
  group,
  staff,
  call,
}: {
  group: Group
  staff: Person[]
  call: (path: string, method: string, body?: unknown) => Promise<boolean>
}) {
  const memberIds = new Set(group.members.map((m) => m.id))
  const candidates = staff.filter((p) => !memberIds.has(p.id))

  return (
    <article className="group">
      <header>
        <h3>{group.name}</h3>
        <label>
          Manager
          <select
            value={group.manager?.id ?? ''}
            onChange={(e) => call(`/groups/${group.id}`, 'PATCH', { managerId: e.target.value || null })}
          >
            <option value="">None</option>
            {staff.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </header>
      {group.members.length ? (
        <ul className="members">
          {group.members.map((m) => (
            <li key={m.id} className={m.active ? undefined : 'inactive'}>
              <span>
                {m.name}
                {!m.active && <span className="muted"> (inactive)</span>}
              </span>
              <button
                className="link"
                aria-label={`Remove ${m.name} from ${group.name}`}
                onClick={() => call(`/groups/${group.id}/members/${m.id}`, 'DELETE')}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted empty-members">No members yet, so tickets routed here wait unassigned</p>
      )}
      {candidates.length > 0 && (
        <select
          aria-label={`Add a member to ${group.name}`}
          value=""
          onChange={(e) => e.target.value && call(`/groups/${group.id}/members/${e.target.value}`, 'PUT')}
        >
          <option value="">Add a member</option>
          {candidates.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
    </article>
  )
}
