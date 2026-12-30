import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, isCustomer, type User } from '../api'
import { useTables } from '../fields'
import MailboxSettings from '../MailboxSettings'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading } from '../RecordParts'

interface Organisation {
  id: string
  name: string
  kind: 'company' | 'individual'
  createdAt: string
  requireTime: boolean
  crmEnabled: boolean
  hrEnabled: boolean
  currency: string
  /** Who has to sign in with a second step. */
  twoStep: 'optional' | 'privileged' | 'everyone'
}

interface Limits {
  plan: 'free' | 'standard' | 'business' | 'enterprise'
  limits: { key: string; label: string; value: number; planValue: number }[]
}

const currencyNames = new Intl.DisplayNames(undefined, { type: 'currency' })
const CURRENCIES = Intl.supportedValuesOf('currency')
  .map((code) => ({ code, name: currencyNames.of(code) ?? code }))
  .sort((a, b) => a.name.localeCompare(b.name))

const PLAN_LABEL: Record<Limits['plan'], string> = { free: 'Free', standard: 'Standard', business: 'Business', enterprise: 'Enterprise' }

/** The plan and the limits in force. Read-only: whoever runs FlowDesk sets the plan. */
function PlanLimits() {
  const [info, setInfo] = useState<Limits | null>(null)
  useEffect(() => {
    api<Limits>('/organisation/limits')
      .then(setInfo)
      .catch(() => setInfo(null))
  }, [])
  if (!info) return null
  return (
    <section className="form plan-limits" aria-labelledby="plan-title">
      <h2 id="plan-title">Plan: {PLAN_LABEL[info.plan]}</h2>
      <p className="muted small">
        Limits keep one person, or one runaway script, from slowing everyone down, and cap what AI agents spend on your provider keys. Over a limit, people see
        “Too many requests” and can try again shortly. To change your plan or a limit, contact whoever runs FlowDesk for you.
      </p>
      <table className="limits-table">
        <tbody>
          {info.limits.map((l) => (
            <tr key={l.key}>
              <th scope="row">{l.label}</th>
              <td>
                {l.value.toLocaleString()}
                {l.value !== l.planValue && <span className="muted small"> (plan: {l.planValue.toLocaleString()})</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/** Who works in HR, asked when employee records are turned on and nobody has the role. */
function FirstHr() {
  const [people, setPeople] = useState<(User & { active: boolean })[] | null>(null)
  const [holders, setHolders] = useState<{ id: string; name: string }[] | null>(null)
  useEffect(() => {
    Promise.all([api<(User & { active: boolean })[]>('/users'), api<{ id: string; name: string }[]>('/organisation/hr-people')])
      .then(([all, hr]) => (setPeople(all.filter((p) => p.active && !isCustomer(p))), setHolders(hr)))
      .catch(() => setHolders([]))
  }, [])
  if (!holders) return null
  if (holders.length) return <p className="muted small">In HR: {holders.map((h) => h.name).join(', ')}.</p>
  return (
    <label>
      Who works in HR
      <select name="firstHrUserId" required defaultValue="">
        <option value="">Choose a person</option>
        {people?.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.email})
          </option>
        ))}
      </select>
      <span className="hint">You choose the first one only, and once. They open every record and give others the role, so pick whoever runs HR rather than IT.</span>
    </label>
  )
}

/** This workspace: its name and whether a company or one person runs it. Admins only. */
export default function OrganisationPage({ onAccessChanged }: { onAccessChanged: (user: User) => void }) {
  const { reload: reloadTables } = useTables()
  const [org, setOrg] = useState<Organisation | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [hrOn, setHrOn] = useState(false)

  useEffect(() => {
    api<Organisation>('/organisation')
      .then((o) => (setOrg(o), setHrOn(o.hrEnabled)))
      .catch(() => setError('Could not load the workspace'))
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const body = { name: String(form.get('name')).trim(), kind: form.get('kind'), requireTime: form.has('requireTime'), crmEnabled: form.has('crmEnabled'), hrEnabled: hrOn, firstHrUserId: (hrOn && form.get('firstHrUserId')) || undefined, currency: form.get('currency') ?? undefined, twoStep: form.get('twoStep') }
      const saved = await api<Organisation>('/organisation', { method: 'PATCH', body })
      setOrg(saved)
      setNotice('Saved.')
      // The menu follows what this person may open, which the switch just changed.
      if (saved.crmEnabled !== org?.crmEnabled || saved.hrEnabled !== org?.hrEnabled) {
        reloadTables()
        onAccessChanged(await api<User>('/me'))
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the workspace')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="narrow">
      <RecordHeader title="Workspace" meta={org ? `Created ${new Date(org.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}` : undefined} />
      {!org ? (
        error ? <ErrorLine>{error}</ErrorLine> : <Loading />
      ) : (
        <form className="form" onSubmit={submit}>
          <label>
            Name
            <input name="name" required minLength={2} maxLength={120} defaultValue={org.name} />
          </label>
          <label>
            Run by
            <select name="kind" defaultValue={org.kind}>
              <option value="company">A company</option>
              <option value="individual">One person</option>
            </select>
          </label>
          <label>
            Two-step sign-in
            <select name="twoStep" defaultValue={org.twoStep}>
              <option value="optional">Each person chooses</option>
              <option value="privileged">Asked of admins, managers, HR and people admins</option>
              <option value="everyone">Asked of everyone</option>
            </select>
            <span className="hint">
              A code from their phone as well as the password. Whoever it’s asked of sets it up at their next click, before anything else. <a href="/account/password">Turn on your own</a> first.
            </span>
          </label>
          <label className="check">
            <input name="requireTime" type="checkbox" defaultChecked={org.requireTime} />
            Ask for time to be logged before a ticket can be resolved
          </label>
          <label className="check">
            <input name="crmEnabled" type="checkbox" defaultChecked={org.crmEnabled} />
            <span>
              Keep companies, contacts and deals (CRM)
              <span className="hint">
                Agents, managers and admins see companies and contacts. People with the Sales role see those and the deals they own; managers and admins see every deal. Your access rules can change
                that. Turning it off hides them and keeps the records.
              </span>
            </span>
          </label>
          {org.crmEnabled && (
            <label>
              Currency of deals
              <select name="currency" defaultValue={org.currency}>
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
              <span className="hint">Changing it doesn’t convert the amounts deals have already.</span>
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={hrOn} onChange={(e) => setHrOn(e.target.checked)} />
            <span>
              Keep employee records (HR)
              <span className="hint">
                Everyone here gets a directory and their own record. Only people with the HR role open the rest: admins don’t, and can’t give that role. Turning it off hides the records and keeps them.
              </span>
            </span>
          </label>
          {hrOn && !org.hrEnabled && <FirstHr />}
          <p className="muted small">
            Everything in this workspace stays in it: people in other workspaces on this server can’t see your tickets, people or settings. Read the <a href="/privacy">privacy notice</a>.
          </p>
          <Notice error={error} notice={notice} />
          <div className="actions">
            <button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>
      )}
      {org && <MailboxSettings />}
      {org && <PlanLimits />}
    </section>
  )
}
