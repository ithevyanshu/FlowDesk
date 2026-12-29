import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { api, ApiError, formatDate } from '../../api'
import { describeHr, EmployeeState, formatDay, PRIVATE_FIELDS, TYPE_LABEL, useHrMe, type Correction, type Employee, type HrLogEntry, type PrivateDetails } from '../../hr'
import { RecordHeader } from '../../Record'
import { ErrorLine, useRun } from '../../RecordParts'
import { Fact } from '../TicketDetail'
import { EmployeeFields, readEmployeeForm } from './EmployeeFields'
import { AttendancePanel } from './AttendancePanel'
import { SalaryPanel } from './SalaryPanel'
import { GoalsPanel } from './GoalsPanel'
import { DocumentsPanel } from './DocumentsPanel'
import { LeavePanel } from './LeavePanel'
import { ChecklistPanel, DeleteRecord, HandoverPanel } from './MovesPanel'

/** The person signed in's own record. */
export function MyDetails() {
  const me = useHrMe()
  const inPortal = useLocation().pathname.startsWith('/hr')
  if (!me) return <p className="muted">Loading…</p>
  if (!me.number)
    return (
      <section className="narrow">
        <RecordHeader back={inPortal ? { to: '/hr', label: 'HR home' } : undefined} title="My details" />
        <p className="empty">HR hasn’t added your record yet, or hasn’t linked it to this account. Ask them to.</p>
      </section>
    )
  return <Record key={me.number} number={me.number} mine inPortal={inPortal} />
}

export default function EmployeeDetail() {
  const { ref = '' } = useParams()
  return <Record key={ref} number={ref} />
}

/** One employee. What shows follows what the API sent: a colleague gets the directory's part. */
function Record({ number, mine, inPortal = true }: { number: string; mine?: boolean; inPortal?: boolean }) {
  const [employee, setEmployee] = useState<Employee | null>(null)
  const [log, setLog] = useState<HrLogEntry[] | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])

  useEffect(() => {
    let current = true
    const path = `/hr/employees/${encodeURIComponent(number)}`
    api<Employee>(path)
      .then(async (e) => {
        const entries = e.seesPrivate ? await api<HrLogEntry[]>(`${path}/log`) : null
        if (!current) return
        setError('')
        setEmployee(e)
        setLog(entries)
      })
      .catch((e) => current && setError(e instanceof ApiError && e.status < 500 ? 'There’s nobody with that number, or they aren’t in the directory.' : 'Could not load this person'))
    return () => {
      current = false
    }
  }, [number, version])

  if (error)
    return (
      <section>
        <p className="error">{error}</p>
        <Link to="/hr/people">Back to people</Link>
      </section>
    )
  if (!employee) return <p className="muted">Loading…</p>
  const known = employee.status !== undefined

  return (
    <section className="detail">
      {inPortal && (
        <Link className="back" to="/hr/people">
          Back to people
        </Link>
      )}
      <div className="detail-head">
        <span className="number">{employee.number}</span>
        <h1>{mine ? 'My details' : employee.name}</h1>
        <div className="badges">
          {employee.status && <EmployeeState status={employee.status} joinedOn={employee.joinedOn} />}
          {(mine || employee.jobTitle) && <span className="muted">{[mine && employee.name, employee.jobTitle].filter(Boolean).join(', ')}</span>}
        </div>
      </div>
      <div className={employee.canEdit ? 'detail-grid' : 'detail-grid solo'}>
        <article>
          <dl className="facts plan-facts">
            <Fact label="Department" value={employee.department?.name} />
            <div>
              <dt>Manager</dt>
              <dd>{employee.manager ? <Link to={`/hr/people/${employee.manager.number}`}>{employee.manager.name}</Link> : <span className="muted">None</span>}</dd>
            </div>
            <Fact label="Location" value={employee.location || null} />
            <div>
              <dt>Work email</dt>
              <dd>{employee.workEmail ? <a href={`mailto:${employee.workEmail}`}>{employee.workEmail}</a> : <span className="muted">Not set</span>}</dd>
            </div>
            <Fact label="Work phone" value={employee.workPhone || null} />
          </dl>
          {known && (
            <>
              <h2>Employment</h2>
              <dl className="facts plan-facts">
                <Fact label="Type" value={TYPE_LABEL[employee.type!]} />
                <Fact label="Joined" value={formatDay(employee.joinedOn)} />
                <Fact label="Probation ends" value={formatDay(employee.probationEndsOn)} />
                {employee.lastWorkingDay && <Fact label="Last working day" value={formatDay(employee.lastWorkingDay)} />}
              </dl>
            </>
          )}
          {employee.reports.length > 0 && (
            <>
              <h2>Reports to {employee.self ? 'you' : employee.name}</h2>
              <ul className="link-list">
                {employee.reports.map((p) => (
                  <li key={p.id}>
                    <Link to={`/hr/people/${p.number}`}>{p.name}</Link>
                    <span className="link-title">{p.jobTitle}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {known && <ChecklistPanel employee={employee} />}
          {known && !employee.self && employee.status !== 'active' && <HandoverPanel employee={employee} onSaved={reload} />}
          {employee.canEdit && <LeavePanel number={employee.number} own={employee.self} />}
          {known && !employee.self && <AttendancePanel employee={employee} />}
          {known && <GoalsPanel employee={employee} />}
          {employee.seesPrivate && <SalaryPanel employee={employee} />}
          {employee.seesPrivate && <Private employee={employee} onSaved={reload} />}
          {employee.seesPrivate && <DocumentsPanel employee={employee} />}
          {employee.self && <Corrections />}
          {log && (
            <>
              <h2>{employee.canEdit ? 'History' : 'Who opened or changed my private details, pay and reviews'}</h2>
              {log.length ? (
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
              ) : (
                <p className="muted small">Nobody but you.</p>
              )}
            </>
          )}
          {employee.canEdit && !employee.self && employee.status === 'left' && <DeleteRecord employee={employee} />}
        </article>
        {employee.canEdit && (
          <aside>
            <EditPanel key={employee.updatedAt} employee={employee} onSaved={reload} />
          </aside>
        )}
      </div>
    </section>
  )
}

function EditPanel({ employee, onSaved }: { employee: Employee; onSaved: () => void }) {
  const { busy, error, run } = useRun(onSaved)
  return (
    <form
      className="edit"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(async () => api(`/hr/employees/${employee.number}`, { method: 'PATCH', body: await readEmployeeForm(form) }))
      }}
    >
      <EmployeeFields employee={employee} />
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}

/** Shown only when asked for: HR opening someone else's is written in their history. */
function Private({ employee, onSaved }: { employee: Employee; onSaved: () => void }) {
  const [details, setDetails] = useState<PrivateDetails | null>(null)
  const [editing, setEditing] = useState(false)
  const { busy, error, run } = useRun(() => {})
  const path = `/hr/employees/${employee.number}/private`
  const filled = details ? PRIVATE_FIELDS.filter((f) => details[f.key]) : []

  return (
    <section aria-labelledby="private-title">
      <div className="related-list-head">
        <h2 id="private-title">Private details</h2>
        {details && !editing && (
          <span className="related-list-actions">
            {employee.canEdit && (
              <button type="button" className="secondary small" onClick={() => setEditing(true)}>
                Edit
              </button>
            )}
            <button type="button" className="secondary small" onClick={() => setDetails(null)}>
              Hide
            </button>
          </span>
        )}
      </div>
      {!details && (
        <>
          <p className="muted small">{employee.self ? 'Your date of birth, address, emergency contact, bank account, PAN and UAN. Only you and HR can open them.' : 'Only the employee and HR can open these. The employee sees that you did.'}</p>
          <button type="button" className="secondary" disabled={busy} onClick={() => void run(async () => setDetails(await api<PrivateDetails>(path)))}>
            {busy ? 'Opening…' : 'Show private details'}
          </button>
        </>
      )}
      {details && !editing && (filled.length ? <dl className="facts plan-facts">{filled.map((f) => <Fact key={f.key} label={f.label} value={'type' in f && f.type === 'date' ? formatDay(details[f.key]) : details[f.key]} />)}</dl> : <p className="muted small">Nothing here yet.</p>)}
      {details && editing && (
        <form
          className="private-form"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            const next = Object.fromEntries(PRIVATE_FIELDS.map((f) => [f.key, String(form.get(f.key) ?? '').trim()]))
            void run(async () => {
              await api(path, { method: 'PATCH', body: next })
              setEditing(false)
              setDetails(null)
              onSaved()
            })
          }}
        >
          {PRIVATE_FIELDS.map((f) => (
            <label key={f.key}>
              {f.label}
              {'long' in f ? <textarea name={f.key} rows={2} maxLength={1000} defaultValue={details[f.key]} /> : <input name={f.key} type={'type' in f ? f.type : 'text'} maxLength={200} defaultValue={details[f.key]} autoComplete="off" />}
            </label>
          ))}
          <div className="row">
            <button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save private details'}
            </button>
            <button type="button" className="secondary" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <ErrorLine>{error}</ErrorLine>
    </section>
  )
}

const ANSWER = { open: 'Waiting for HR', done: 'Corrected', declined: 'Not changed' }

/** People don't edit their own record: they say what's wrong, and HR changes it. */
function Corrections() {
  const [sent, setSent] = useState<Correction[]>([])
  const { busy, error, run } = useRun(() => {}, 'Could not send it. Try again.')
  useEffect(() => {
    api<Correction[]>('/hr/me/corrections')
      .then(setSent)
      .catch(() => {})
  }, [])
  return (
    <section aria-labelledby="corrections-title">
      <h2 id="corrections-title">Something wrong or out of date?</h2>
      <form
        className="noteform"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault()
          const form = e.currentTarget
          void run(async () => {
            setSent(await api<Correction[]>('/hr/me/corrections', { body: { message: new FormData(form).get('message') } }))
            form.reset()
          })
        }}
      >
        <label>
          What should HR change?
          <textarea name="message" rows={3} required minLength={3} maxLength={4000} />
          <span className="hint">Only HR reads this.</span>
        </label>
        <div className="row">
          <button type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send to HR'}
          </button>
        </div>
        <ErrorLine>{error}</ErrorLine>
      </form>
      {sent.length > 0 && (
        <ul className="corrections">
          {sent.map((c) => (
            <li key={c.id}>
              <p className="prewrap">{c.message}</p>
              <p className="muted small">
                {ANSWER[c.state]}, sent {formatDate(c.createdAt)}
              </p>
              {c.reply && <p className="prewrap">HR: {c.reply}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
