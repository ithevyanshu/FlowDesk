import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { api, ApiError, AVAILABILITY_LABEL, can, isCustomer, isStaffRoles, ROLE_LABEL, ROLE_NOTE, ROLES, type Group, type User } from '../api'
import { Notice, RecordHeader } from '../Record'
import { readCustom, useFields } from '../fields'
import { CustomInputs } from '../FieldInputs'
import type { Person } from './UsersList'
import { ErrorLine, Loading } from '../RecordParts'

/** One person: a new account (/users/new) or an existing one (/users/:id). */
export default function UserForm({ me }: { me: User }) {
  const { id } = useParams()
  const isNew = !id
  const navigate = useNavigate()
  const location = useLocation()
  const [person, setPerson] = useState<Person | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const writable = can(me, 'users', 'write')
  const self = person?.id === me.id
  const customer = !!person && isCustomer(person)
  const rules = useFields('users')

  useEffect(() => {
    if (!id) return
    api<Person[]>('/users')
      .then((all) => {
        const found = all.find((p) => p.id === id)
        if (found) setPerson(found)
        else setError('No such user.')
      })
      .catch(() => setError('Could not load the user'))
    if (can(me, 'groups', 'read')) api<Group[]>('/groups').then(setGroups).catch(() => {})
  }, [id, me])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const roles = ROLES.filter((r) => form.has(`role.${r}`))
    const kept = person?.roles.includes('hr') ? [...roles, 'hr' as const] : roles
    const custom = readCustom(form, rules.custom)
    if (!roles.length && !customer) return setError('Pick at least one role.')
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (isNew) {
        const created = await api<User>('/users', {
          body: { name: form.get('name'), email: form.get('email'), password: form.get('password'), roles, custom },
        })
        navigate(`/users/${created.id}`, {
          state: { notice: `Added ${created.name}. Share the temporary password securely; they choose their own at first sign-in.` },
        })
      } else {
        const updated = await api<User>(`/users/${id}`, { method: 'PATCH', body: { name: form.get('name'), ...(roles.length && { roles }), custom } })
        // Your own roles decide what the app shows you: start again with the new ones.
        if (self && [...kept].sort().join() !== [...(person?.roles ?? [])].sort().join()) return window.location.reload()
        setPerson((p) => (p ? { ...p, ...updated } : p))
        setNotice('Saved.')
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the user')
    } finally {
      setBusy(false)
    }
  }

  async function setActive(active: boolean) {
    if (!person) return
    setError('')
    setNotice('')
    try {
      await api(`/users/${person.id}`, { method: 'PATCH', body: { active } })
      setPerson({ ...person, active })
      setNotice(active ? `${person.name} can sign in again.` : `${person.name} is deactivated and signed out at their next click.`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update the user')
    }
  }

  async function resetPassword() {
    if (!person) return
    if (!confirm(`Give ${person.name} a new temporary password? They are signed out everywhere and choose a new password at next sign-in.`)) return
    setError('')
    setNotice('')
    try {
      const { temporaryPassword } = await api<{ temporaryPassword: string }>(`/users/${person.id}/reset-password`, { method: 'POST' })
      setNotice(`${person.name}'s temporary password is ${temporaryPassword}. It is shown only now: hand it over in person or by chat.`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not reset the password')
    }
  }

  // A notice handed over from the create step.
  const handed = (location.state as { notice?: string } | null)?.notice
  const memberOf = person ? groups.filter((g) => g.members.some((m) => m.id === person.id)) : []
  const staffPerson = person ? isStaffRoles(person.roles) : false

  if (!isNew && !person) {
    return (
      <section className="narrow">
        <RecordHeader back={{ to: '/users', label: 'Users' }} title="User" />
        {error ? <ErrorLine>{error}</ErrorLine> : <Loading />}
      </section>
    )
  }

  return (
    <section className="record">
      <RecordHeader
        back={{ to: '/users', label: 'Users' }}
        title={isNew ? 'New user' : person!.name}
        meta={
          person && (
            <span className="meta-parts">
              <span>{person.email}</span>
              <span>{person.active ? AVAILABILITY_LABEL[person.availability ?? 'available'] : 'Inactive'}</span>
            </span>
          )
        }
        related={
          person
            ? [
                { to: `/tickets?${new URLSearchParams({ requester: person.id, status: '' })}`, label: 'Tickets they raised' },
                ...(staffPerson ? [{ to: `/tickets?${new URLSearchParams({ assignee: person.id })}`, label: 'Tickets assigned to them' }] : []),
                ...(can(me, 'groups', 'read') ? [{ to: '/groups', label: 'Groups' }] : []),
              ]
            : [{ to: '/users/import', label: 'Import many from a file' }]
        }
      />
      <div className="record-grid">
        <form className="form" onSubmit={submit}>
          <h2 className="form-title">Details</h2>
          <label>
            Name
            <input name="name" required maxLength={200} defaultValue={person?.name} disabled={!writable} />
          </label>
          <label>
            Email
            <input name="email" type="email" required defaultValue={person?.email} disabled={!isNew} />
          </label>
          {isNew && (
            <label>
              Temporary password
              <input name="password" type="text" required minLength={12} maxLength={128} autoComplete="new-password" />
              <span className="hint">At least 12 characters. They choose their own when they first sign in.</span>
            </label>
          )}
          <fieldset className="roles">
            <legend>Roles</legend>
            {customer && (
              <p className="hint">
                A customer: they can sign in to the customer portal only, and only once a contact’s page lets them. Give them a role below only if they work here. It ends their customer access.
              </p>
            )}
            {person?.roles.includes('hr') && <p className="hint">They also have the HR role. Only someone in HR gives it, takes it away, or resets this person’s password.</p>}
            {ROLES.map((r) => (
              <label key={r} className="check">
                <input
                  type="checkbox"
                  name={`role.${r}`}
                  defaultChecked={person ? person.roles.includes(r) : r === 'requester'}
                  disabled={!writable}
                />
                <span>
                  {ROLE_LABEL[r]}
                  <span className="hint"> {ROLE_NOTE[r]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {self && writable && (
            <p className="muted small">These are your own roles. FlowDesk reloads after you save them, so menus and permissions match.</p>
          )}
          <CustomInputs fields={rules.custom} values={person?.custom} required={rules.required} disabled={!writable} />
          <Notice error={error} notice={notice || handed} />
          {writable && (
            <div className="actions">
              <Link className="button secondary" to="/users">
                Cancel
              </Link>
              <button type="submit" disabled={busy}>
                {busy ? 'Saving…' : isNew ? 'Create user' : 'Save changes'}
              </button>
            </div>
          )}
        </form>

        {person && (
          <aside className="record-side">
            <div className="panel">
              <h2>Groups</h2>
              {memberOf.length ? (
                <ul className="link-list">
                  {memberOf.map((g) => (
                    <li key={g.id}>
                      <Link to={`/groups/${g.id}`}>{g.name}</Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">{staffPerson ? 'Not in any group yet.' : 'Only agents, managers and admins join groups.'}</p>
              )}
              {staffPerson && can(me, 'groups', 'write') && (
                <Link to="/groups" className="small">
                  Add them to a group
                </Link>
              )}
            </div>
            {writable && !self && (
              <div className="panel">
                <h2>Account</h2>
                <div className="stack">
                  {person.active && !customer && (!person.roles.includes('hr') || me.roles.includes('hr')) && (
                    <button className="secondary" onClick={resetPassword}>
                      Reset password
                    </button>
                  )}
                  <button className="secondary" onClick={() => setActive(!person.active)}>
                    {person.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </section>
  )
}
