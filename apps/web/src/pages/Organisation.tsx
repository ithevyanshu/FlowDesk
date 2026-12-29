import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, type User } from '../api'
import { useTables } from '../fields'
import MailboxSettings from '../MailboxSettings'
import { Notice, RecordHeader } from '../Record'

interface Organisation {
  id: string
  name: string
  kind: 'company' | 'individual'
  createdAt: string
  requireTime: boolean
  crmEnabled: boolean
  currency: string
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

/** This workspace: its name and whether a company or one person runs it. Admins only. */
export default function OrganisationPage({ onAccessChanged }: { onAccessChanged: (user: User) => void }) {
  const { reload: reloadTables } = useTables()
  const [org, setOrg] = useState<Organisation | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<Organisation>('/organisation')
      .then(setOrg)
      .catch(() => setError('Could not load the workspace'))
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const body = { name: String(form.get('name')).trim(), kind: form.get('kind'), requireTime: form.has('requireTime'), crmEnabled: form.has('crmEnabled'), currency: form.get('currency') ?? undefined }
      const saved = await api<Organisation>('/organisation', { method: 'PATCH', body })
      setOrg(saved)
      setNotice('Saved.')
      // The menu follows what this person may open, which the switch just changed.
      if (saved.crmEnabled !== org?.crmEnabled) {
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
        error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>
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
