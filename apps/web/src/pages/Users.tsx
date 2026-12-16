import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, type Role, type User } from '../api'
import ImportUsers from './ImportUsers'

type Row = User & { active: boolean }
const ROLES: Role[] = ['requester', 'agent', 'approver', 'manager', 'admin']
const ROLE_LABEL: Record<Role, string> = { requester: 'Requester', agent: 'Agent', approver: 'Approver', manager: 'Manager', admin: 'Admin' }

export default function Users({ me }: { me: User }) {
  const [users, setUsers] = useState<Row[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () => api<Row[]>('/users').then(setUsers).catch(() => setError('Could not load users'))
  useEffect(() => {
    load()
  }, [])

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formEl = event.currentTarget
    const form = new FormData(formEl)
    const roles = ROLES.filter((r) => form.has(`role.${r}`))
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const user = await api<User>('/users', {
        body: { name: form.get('name'), email: form.get('email'), password: form.get('password'), roles: roles.length ? roles : ['requester'] },
      })
      setNotice(`Added ${user.name}. Share the password with them securely; they choose their own at first sign-in.`)
      formEl.reset()
      await load()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not add the user')
    } finally {
      setBusy(false)
    }
  }

  async function update(id: string, changes: Partial<Pick<Row, 'roles' | 'active'>>) {
    setError('')
    try {
      await api(`/users/${id}`, { method: 'PATCH', body: changes })
      await load()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update the user')
    }
  }

  async function reset(u: Row) {
    if (!confirm(`Give ${u.name} a new temporary password? They are signed out everywhere and choose a new password at next sign-in.`)) return
    setError('')
    setNotice('')
    try {
      const { temporaryPassword } = await api<{ temporaryPassword: string }>(`/users/${u.id}/reset-password`, { method: 'POST' })
      setNotice(`${u.name}'s temporary password is ${temporaryPassword}. It is shown only now: hand it over in person or by chat.`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not reset the password')
    }
  }

  return (
    <section>
      <h1>Users</h1>
      <ImportUsers onImported={load} />
      <form className="form" onSubmit={add}>
        <h2 className="form-title">Add a user</h2>
        <div className="row3">
          <label>
            Name
            <input name="name" required maxLength={200} />
          </label>
          <label>
            Email
            <input name="email" type="email" required />
          </label>
          <label>
            Temporary password
            <input name="password" type="text" required minLength={12} maxLength={128} autoComplete="new-password" />
          </label>
        </div>
        <fieldset className="roles">
          <legend>Roles</legend>
          {ROLES.map((r) => (
            <label key={r} className="check">
              <input type="checkbox" name={`role.${r}`} defaultChecked={r === 'requester'} /> {ROLE_LABEL[r]}
            </label>
          ))}
        </fieldset>
        {error && <p role="alert" className="error">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <div className="actions">
          <button type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add user'}</button>
        </div>
      </form>

      <table className="tickets admin">
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Roles</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td>
              <td>{u.email}</td>
              <td>
                <div className="roles-inline">
                  {ROLES.map((r) => (
                    <label key={r} className="check">
                      <input
                        type="checkbox"
                        checked={u.roles.includes(r)}
                        disabled={u.id === me.id}
                        onChange={(e) => {
                          const roles = e.target.checked ? [...u.roles, r] : u.roles.filter((x) => x !== r)
                          if (roles.length) update(u.id, { roles })
                        }}
                      />
                      {ROLE_LABEL[r]}
                    </label>
                  ))}
                </div>
              </td>
              <td>
                <div className="status-cell">
                  <span className={`state ${u.active ? 'active' : 'inactive'}`}>{u.active ? 'Active' : 'Inactive'}</span>
                  {u.id === me.id ? (
                    <span className="muted">You</span>
                  ) : (
                    <>
                      <button className="link" onClick={() => update(u.id, { active: !u.active })}>
                        {u.active ? 'Deactivate' : 'Reactivate'}
                      </button>
                      {u.active && (
                        <button className="link" onClick={() => reset(u)}>
                          Reset password
                        </button>
                      )}
                    </>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
