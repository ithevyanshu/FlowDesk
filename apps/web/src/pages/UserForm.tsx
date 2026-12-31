import { Fragment, useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { api, ApiError, AVAILABILITY_LABEL, can, formatDate, isCustomer, isHr, isStaffRoles, joinsGroups, readsTickets, ROLE_GROUPS, ROLE_LABEL, ROLE_NOTE, ROLES, type Group, type Role, type User } from '../api'
import { Notice, RecordHeader } from '../Record'
import { readCustom, useFields } from '../fields'
import { CustomInputs } from '../FieldInputs'
import type { Person } from './UsersList'
import { ErrorLine, Loading } from '../RecordParts'

/** What anyone who manages people may give; the rest takes an admin, or having the role. As in the API's account limits. */
const EVERYDAY_ROLES: Role[] = ['requester', 'agent', 'approver', 'knowledge_editor', 'list_editor', 'sales', 'customer']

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
  const self = person?.id === me.id
  // The API keeps these to admins, whatever the access rules say.
  const admin = me.roles.includes('admin')
  const gives = (r: Role) => admin || EVERYDAY_ROLES.includes(r) || (r !== 'admin' && me.roles.includes(r))
  const kept = !admin && !self && !!person?.roles.some((r) => r === 'hr' || !gives(r))
  const writable = can(me, 'users', 'write') && !kept
  const setsRoles = writable && (admin || !self)
  const customer = !!person && isCustomer(person)
  const rules = useFields('users')
  // Anyone else who adds people sends a link, so they never know someone's password.
  const [byLink, setByLink] = useState(true)
  // A new account can be for someone HR has a record of: then it goes to their work email, by link only.
  const [params, setParams] = useSearchParams()
  const [employees, setEmployees] = useState<{ number: string; name: string; workEmail: string; jobTitle: string }[]>([])
  const employee = isNew ? employees.find((e) => e.number === params.get('employee')) : undefined
  useEffect(() => {
    if (isNew && me.hrEnabled) api<typeof employees>('/users/employees-without-account').then(setEmployees).catch(() => {})
  }, [isNew, me])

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
    const saved = person?.roles.includes('hr') ? [...roles, 'hr' as const] : roles
    const custom = readCustom(form, rules.custom)
    if (setsRoles && !roles.length && !customer) return setError('Pick at least one role.')
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (isNew) {
        const created = await api<User & { linkSent: boolean }>('/users', {
          body: { name: form.get('name'), email: form.get('email'), password: form.get('password') ?? undefined, roles, custom, ...(employee && { employee: employee.number }) },
        })
        navigate(`/users/${created.id}`, {
          state: {
            notice: created.linkSent
              ? `Added ${created.name}. A link to choose their password is on its way to ${created.email}.`
              : `Added ${created.name}. Share the temporary password securely; they choose their own at first sign-in.`,
          },
        })
      } else {
        const updated = await api<User>(`/users/${id}`, { method: 'PATCH', body: { name: form.get('name'), ...(setsRoles && roles.length && { roles }), custom } })
        // Your own roles decide what the app shows you: start again with the new ones.
        if (self && setsRoles && [...saved].sort().join() !== [...(person?.roles ?? [])].sort().join()) return window.location.reload()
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
    if (!active) {
      const open = readsTickets(me) && staffPerson ? await api<{ total: number }>(`/tickets?${new URLSearchParams({ assignee: person.id, status: 'new,pending_approval,assigned,in_progress,on_hold', pageSize: '1' })}`).then((p) => p.total, () => 0) : 0
      const work = open ? ` ${open} open ${open === 1 ? 'ticket stays' : 'tickets stay'} assigned to them until someone moves ${open === 1 ? 'it' : 'them'}.` : ''
      if (!confirm(`Deactivate ${person.name}? They’re signed out and can’t sign in until you reactivate them.${work}`)) return
    }
    try {
      await api(`/users/${person.id}`, { method: 'PATCH', body: { active } })
      setPerson({ ...person, active })
      setNotice(active ? `${person.name} can sign in again.` : `${person.name} is deactivated and signed out at their next click.`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update the user')
    }
  }

  async function sendLink() {
    if (!person) return
    setError('')
    setNotice('')
    try {
      const { sentTo } = await api<{ sentTo: string }>(`/users/${person.id}/reset-password`, { body: { by: 'email' } })
      setNotice(`A link to choose a new password is on its way to ${sentTo}. Their password stays as it is until they use it.`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not send the link')
    }
  }

  async function resetPassword() {
    if (!person) return
    if (!confirm(`Give ${person.name} a new temporary password? They are signed out everywhere, their access tokens stop working, and they choose a new password at next sign-in.`)) return
    setError('')
    setNotice('')
    try {
      const { temporaryPassword } = await api<{ temporaryPassword: string }>(`/users/${person.id}/reset-password`, { body: { by: 'temporary' } })
      setNotice(`${person.name}'s temporary password is ${temporaryPassword}. It is shown only now: hand it over in person or by chat.`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not reset the password')
    }
  }

  // A notice handed over from the create step.
  const handed = (location.state as { notice?: string } | null)?.notice
  const memberOf = person ? groups.filter((g) => g.members.some((m) => m.id === person.id)) : []
  const staffPerson = person ? isStaffRoles(person.roles) : false
  const joins = person ? joinsGroups(person.roles) : false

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
                ...(readsTickets(me) ? [{ to: `/tickets?${new URLSearchParams({ requester: person.id, status: '' })}`, label: 'Tickets they raised' }] : []),
                ...(staffPerson && readsTickets(me) ? [{ to: `/tickets?${new URLSearchParams({ assignee: person.id })}`, label: 'Tickets assigned to them' }] : []),
                ...(!customer && can(me, 'assets', 'read') ? [{ to: `/assets?${new URLSearchParams({ owner: person.id })}`, label: 'Assets they have' }] : []),
                ...(!customer && can(me, 'companies', 'read') ? [{ to: `/companies?${new URLSearchParams({ owner: person.id })}`, label: 'Companies they look after' }] : []),
                ...(!customer && can(me, 'deals', 'read') ? [{ to: `/deals?${new URLSearchParams({ owner: person.id })}`, label: 'Their deals' }] : []),
                ...(person.contactId ? [{ to: `/contacts/${person.contactId}`, label: 'Their contact' }] : []),
                ...(can(me, 'groups', 'read') ? [{ to: '/groups', label: 'Groups' }] : []),
              ]
            : [{ to: '/users/import', label: 'Import many from a file' }]
        }
      />
      <div className="record-grid">
        <form className="form" onSubmit={submit}>
          <h2 className="form-title">Details</h2>
          {isNew && employees.length > 0 && (
            <label>
              Employee
              <select
                value={employee?.number ?? ''}
                onChange={(e) => {
                  setByLink(true)
                  setParams(e.target.value ? { employee: e.target.value } : {}, { replace: true })
                }}
              >
                <option value="">Nobody with a record</option>
                {employees.map((e) => (
                  <option key={e.number} value={e.number}>
                    {e.name} ({[e.number, e.jobTitle].filter(Boolean).join(', ')})
                  </option>
                ))}
              </select>
              <span className="hint">{employee ? 'The account goes with their record, private details included, so it uses the work email HR has for them.' : 'Pick someone HR has a record of, and the account is linked to it.'}</span>
            </label>
          )}
          <label>
            Name
            <input key={employee?.number} name="name" required maxLength={200} defaultValue={person?.name ?? employee?.name} disabled={!writable} />
          </label>
          <label>
            Email
            <input key={employee?.number} name="email" type="email" required defaultValue={person?.email ?? employee?.workEmail} readOnly={!!employee} disabled={!isNew} />
          </label>
          {isNew && (
            <>
              {admin && !employee ? (
                <label>
                  Password
                  <select value={byLink ? 'link' : 'temporary'} onChange={(e) => setByLink(e.target.value === 'link')}>
                    <option value="link">Email them a link to choose it</option>
                    <option value="temporary">Give them a temporary one myself</option>
                  </select>
                  {byLink && <span className="hint">Needs outgoing email that works.</span>}
                </label>
              ) : (
                <p className="muted small">They get an email with a link to choose their password.</p>
              )}
              {!byLink && (
                <label>
                  Temporary password
                  <input name="password" type="text" required minLength={12} maxLength={128} autoComplete="new-password" />
                  <span className="hint">At least 12 characters. They choose their own when they first sign in.</span>
                </label>
              )}
            </>
          )}
          <fieldset className="roles">
            <legend>Roles</legend>
            {customer && (
              <p className="hint">
                A customer: they can sign in to the customer portal only, and only once a contact’s page lets them. Give them a role below only if they work here. It ends their customer access.
              </p>
            )}
            {person?.roles.includes('hr') && <p className="hint">They also have the HR role. Only someone in HR gives it, takes it away, or resets this person’s password.</p>}
            {kept && <p className="hint">Only an admin changes the account of someone who can do more here than you.</p>}
            {setsRoles && !admin && <p className="hint">You can give the everyday roles, and those you have. An admin gives the others.</p>}
            {ROLE_GROUPS.map((g) => (
              <Fragment key={g.name}>
                <p className="roles-head">{g.name}</p>
                {g.roles.map((r) => (
                  <label key={r} className="check">
                    <input
                      type="checkbox"
                      name={`role.${r}`}
                      defaultChecked={person ? person.roles.includes(r) : r === 'requester'}
                      disabled={!setsRoles || !gives(r)}
                    />
                    <span>
                      {ROLE_LABEL[r]}
                      <span className="hint"> {ROLE_NOTE[r]}</span>
                    </span>
                  </label>
                ))}
              </Fragment>
            ))}
            <p className="hint">Roles add up. Someone who should also raise tickets needs Requester too.</p>
          </fieldset>
          {self && writable && !setsRoles && <p className="muted small">These are your own roles, so someone else changes them.</p>}
          {self && setsRoles && (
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
            {me.hrEnabled && !customer && (
              <div className="panel">
                <h2>Employee record</h2>
                {person.employee ? (
                  <Link to={`/people/${person.employee.number}`}>
                    {person.employee.name} ({person.employee.number})
                  </Link>
                ) : isHr(me) && person.active ? (
                  <Link to={`/people/new?account=${person.id}`}>Add an employee record</Link>
                ) : (
                  <p className="muted small">None in the directory. HR adds it.</p>
                )}
              </div>
            )}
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
                <p className="muted small">{joins ? 'Not in any group yet.' : 'Their roles don’t work in groups.'}</p>
              )}
              {joins && can(me, 'groups', 'write') && (
                <Link to="/groups" className="small">
                  Add them to a group
                </Link>
              )}
            </div>
            {writable && !self && (
              <div className="panel">
                <h2>Account</h2>
                <div className="stack">
                  {person.active && !customer && (
                    <button className="secondary" onClick={() => void sendLink()}>
                      Email a password link
                    </button>
                  )}
                  {admin && person.active && !customer && (!person.roles.includes('hr') || me.roles.includes('hr')) && (
                    <button className="secondary" onClick={resetPassword}>
                      Give a temporary password
                    </button>
                  )}
                  <button className="secondary" onClick={() => setActive(!person.active)}>
                    {person.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                </div>
              </div>
            )}
            {writable && !self && !customer && <SignInPanel person={person} onNotice={setNotice} onError={setError} />}
          </aside>
        )}
      </div>
    </section>
  )
}

interface SignInInfo {
  twoStep: boolean
  tokens: { id: string; name: string; access: 'read' | 'write'; lastUsedAt: string | null; expiresAt: string | null }[]
}

/** How they get in besides their password: the second step, and the tokens their AI assistants use. */
function SignInPanel({ person, onNotice, onError }: { person: Person; onNotice: (text: string) => void; onError: (text: string) => void }) {
  const [info, setInfo] = useState<SignInInfo | null>(null)
  useEffect(() => {
    api<SignInInfo>(`/users/${person.id}/sign-in`)
      .then(setInfo)
      .catch(() => setInfo(null))
  }, [person.id])
  if (!info) return null

  async function act(work: () => Promise<unknown>, next: SignInInfo, notice: string) {
    onError('')
    onNotice('')
    try {
      await work()
      setInfo(next)
      onNotice(notice)
    } catch (e) {
      onError(e instanceof ApiError ? e.message : 'Could not change that')
    }
  }
  const reset = () => {
    if (!confirm(`Turn off two-step sign-in for ${person.name}? Do it only when you’re sure it’s them asking: afterwards the password alone signs in. They’re signed out everywhere.`)) return
    void act(() => api(`/users/${person.id}/two-step/reset`, { method: 'POST' }), { ...info, twoStep: false }, `${person.name} signs in with their password alone until they set it up again.`)
  }
  const revoke = (t: SignInInfo['tokens'][number]) => {
    if (!confirm(`Revoke “${t.name}”? Whatever uses it stops working at once.`)) return
    void act(() => api(`/users/${person.id}/tokens/${encodeURIComponent(t.id)}`, { method: 'DELETE' }), { ...info, tokens: info.tokens.filter((x) => x.id !== t.id) }, `“${t.name}” is revoked.`)
  }
  return (
    <div className="panel">
      <h2>Sign-in</h2>
      <div className="stack">
        <p className="small">Two-step sign-in is {info.twoStep ? 'on' : 'off'}.</p>
        {info.twoStep && (
          <button type="button" className="secondary" onClick={reset}>
            Reset two-step sign-in
          </button>
        )}
        <p className="small">{info.tokens.length ? 'Access tokens for AI assistants:' : 'No access tokens.'}</p>
        {info.tokens.map((t) => (
          <div key={t.id} className="small">
            {t.name}{' '}
            <span className="muted">
              ({t.access === 'write' ? 'can change tickets' : 'look up only'}, {t.lastUsedAt ? `last used ${formatDate(t.lastUsedAt)}` : 'not used yet'}){' '}
            </span>
            <button type="button" className="link-button" onClick={() => revoke(t)} aria-label={`Revoke ${t.name}`}>
              Revoke
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
