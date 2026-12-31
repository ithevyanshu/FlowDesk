import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, formatDate, type User } from '../../api'
import { describeHr, type Department, type HrLogEntry } from '../../hr'
import { Link } from '../../nav/Link'
import { RecordHeader } from '../../Record'
import { ErrorLine, useRun } from '../../RecordParts'
import { LeaverSettings } from './LeaverSettings'

interface Holder {
  id: string
  name: string
  email: string
  active: boolean
}

/** Departments, who works in HR, and what changed about either. HR only. */
export default function HrSetup({ me }: { me: User }) {
  const [departments, setDepartments] = useState<Department[]>([])
  const [holders, setHolders] = useState<Holder[]>([])
  const [accounts, setAccounts] = useState<Omit<Holder, 'active'>[]>([])
  const [log, setLog] = useState<HrLogEntry[]>([])
  const [failed, setFailed] = useState('')
  const load = useCallback(() => {
    Promise.all([api<Department[]>('/hr/departments'), api<Holder[]>('/hr/people'), api<Omit<Holder, 'active'>[]>('/hr/accounts'), api<HrLogEntry[]>('/hr/log')])
      .then(([d, h, a, l]) => (setDepartments(d), setHolders(h), setAccounts(a), setLog(l)))
      .catch(() => setFailed('Could not load the HR setup'))
  }, [])
  useEffect(load, [load])
  const unit = useRun(load)
  const role = useRun(load)
  const others = accounts.filter((a) => !holders.some((h) => h.id === a.id))

  function take(person: Holder) {
    const self = person.id === me.id
    if (!confirm(self ? 'Take the HR role from yourself? You lose access to employee records at once, and only someone else in HR can give it back.' : `Take the HR role from ${person.name}? They lose access to employee records at once.`)) return
    void role.run(async () => {
      await api(`/hr/people/${person.id}`, { method: 'DELETE' })
      if (self) window.location.assign('/')
    })
  }

  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/hr', label: 'HR home' }} title="HR setup" />
      <ErrorLine>{failed}</ErrorLine>
      <section className="form hr-setup" aria-labelledby="hr-role">
        <h2 id="hr-role">Who works in HR</h2>
        <p className="muted small">They open and change every employee’s record, private details included. Admins can’t, and can’t give this role. Keep at least two people here: if the only one can’t sign in, it takes someone with access to the server to help.</p>
        <ul className="link-list">
          {holders.map((h) => (
            <li key={h.id}>
              <span className="link-title">
                {h.name} <span className="muted">{h.email}</span>
              </span>
              {!h.active && <span className="muted">Switched off</span>}
              <button type="button" className="link" disabled={role.busy || holders.length === 1} onClick={() => take(h)} aria-label={`Take the HR role from ${h.name}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <form
          className="link-form"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const id = String(new FormData(e.currentTarget).get('userId') ?? '')
            if (id) void role.run(() => api(`/hr/people/${id}`, { method: 'PUT', body: {} }))
          }}
        >
          <label>
            Add someone
            <select name="userId" key={holders.length} defaultValue="" required>
              <option value="">Choose a person</option>
              {others.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.email})
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={role.busy}>
            Give HR role
          </button>
        </form>
        <ErrorLine>{role.error}</ErrorLine>
      </section>

      <section className="form hr-setup" aria-labelledby="hr-departments">
        <h2 id="hr-departments">Departments</h2>
        {departments.length > 0 ? (
          <ul className="link-list">
            {departments.map((d) => (
              <DepartmentRow key={`${d.id}:${d.name}`} department={d} onSaved={load} />
            ))}
          </ul>
        ) : (
          <p className="muted small">None yet. An import adds the ones its file names.</p>
        )}
        <form
          className="link-form"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const form = e.currentTarget
            void unit.run(async () => {
              await api('/hr/departments', { body: { name: new FormData(form).get('name') } })
              form.reset()
            })
          }}
        >
          <label>
            New department
            <input name="name" required minLength={2} maxLength={120} />
          </label>
          <button type="submit" disabled={unit.busy}>
            Add department
          </button>
        </form>
        <ErrorLine>{unit.error}</ErrorLine>
      </section>

      <LeaverSettings />

      {log.length > 0 && (
        <section className="form hr-setup" aria-labelledby="hr-log">
          <h2 id="hr-log">Changes here</h2>
          <ol className="feed">
            {log.map((e) => (
              <li key={e.id} className="event">
                <span>
                  <strong>{e.actor}</strong> {describeHr(e)}
                </span>
                <time className="when">{formatDate(e.createdAt)}</time>
              </li>
            ))}
          </ol>
        </section>
      )}
    </section>
  )
}

function DepartmentRow({ department: d, onSaved }: { department: Department; onSaved: () => void }) {
  const [editing, setEditing] = useState(false)
  const { busy, error, run } = useRun(onSaved)
  if (editing)
    return (
      <li>
        <form
          className="link-form"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const name = new FormData(e.currentTarget).get('name')
            void run(async () => {
              await api(`/hr/departments/${d.id}`, { method: 'PATCH', body: { name } })
              setEditing(false)
            })
          }}
        >
          <label>
            Name
            <input name="name" required minLength={2} maxLength={120} defaultValue={d.name} autoFocus />
          </label>
          <button type="submit" disabled={busy}>
            Save
          </button>
          <button type="button" className="secondary" onClick={() => setEditing(false)}>
            Cancel
          </button>
          <ErrorLine>{error}</ErrorLine>
        </form>
      </li>
    )
  return (
    <li>
      <Link to={`/hr/people?department=${d.id}`}>{d.name}</Link>
      <span className="muted">
        {d.people} {d.people === 1 ? 'person' : 'people'}
      </span>
      <ErrorLine>{error}</ErrorLine>
      <button type="button" className="link" onClick={() => setEditing(true)} aria-label={`Rename ${d.name}`}>
        Rename
      </button>
      {d.people === 0 && (
        <button type="button" className="link" disabled={busy} onClick={() => void run(() => api(`/hr/departments/${d.id}`, { method: 'DELETE' }))} aria-label={`Remove ${d.name}`}>
          Remove
        </button>
      )}
    </li>
  )
}
