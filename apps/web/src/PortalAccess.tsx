import { useState } from 'react'
import { api } from './api'
import type { Contact } from './crm'
import { ErrorLine, useRun } from './RecordParts'

/** Whether a contact can sign in to the customer portal, and what they see there. */
export function PortalAccess({ contact, onChanged }: { contact: Contact; onChanged: () => void }) {
  const { busy, error, run } = useRun(onChanged)
  const [password, setPassword] = useState('')
  const [companyTickets, setCompanyTickets] = useState(false)
  const path = `/contacts/${contact.id}/portal`
  const missing = !contact.active ? 'They’ve left the company, so they can’t sign in.' : !contact.email ? 'Add their email address first: it’s what they sign in with.' : ''
  const everyone = contact.company ? `See every ticket raised at ${contact.company.name}, not only their own` : ''

  const save = (value: boolean) =>
    run(async () => {
      const { temporaryPassword } = await api<{ temporaryPassword: string | null }>(path, { method: 'PUT', body: { companyTickets: value } })
      if (temporaryPassword) setPassword(temporaryPassword)
    })
  const reset = () => {
    if (!window.confirm(`Give ${contact.name} a new temporary password? They’re signed out everywhere.`)) return
    void run(async () => setPassword((await api<{ temporaryPassword: string }>(`${path}/password`, { method: 'POST' })).temporaryPassword))
  }
  const remove = () => {
    if (!window.confirm(`End ${contact.name}’s portal access? They’re signed out at once. Their tickets stay, and they can still write by email.`)) return
    setPassword('')
    void run(() => api(path, { method: 'DELETE' }))
  }

  return (
    <div className="portal-access">
      <h2>Customer portal</h2>
      {contact.portal ? (
        <>
          <p>
            {contact.active ? 'Signs in' : 'Would sign in'} with {contact.account?.email}.{!contact.active && ' Not while they’re marked as having left.'}
          </p>
          {contact.canManagePortal ? (
            <>
              {everyone && (
                <label className="check">
                  <input type="checkbox" checked={contact.portal.companyTickets} disabled={busy} onChange={(e) => void save(e.target.checked)} /> {everyone}
                </label>
              )}
              <div className="actions">
                <button type="button" className="secondary" disabled={busy} onClick={reset}>
                  New password
                </button>
                <button type="button" className="secondary danger" disabled={busy} onClick={remove}>
                  End access
                </button>
              </div>
            </>
          ) : (
            contact.portal.companyTickets && <p className="hint">They see every ticket raised at their company.</p>
          )}
        </>
      ) : missing ? (
        <p className="muted">{missing}</p>
      ) : (
        <>
          <p className="hint">They’d sign in to raise and follow tickets, and see only what’s marked for customers.</p>
          {everyone && (
            <label className="check">
              <input type="checkbox" checked={companyTickets} disabled={busy} onChange={(e) => setCompanyTickets(e.target.checked)} /> {everyone}
            </label>
          )}
          <button type="button" disabled={busy} onClick={() => void save(companyTickets && !!everyone)}>
            Let them sign in
          </button>
        </>
      )}
      {password && (
        <p className="notice" role="status">
          Their temporary password is <code>{password}</code>. It’s shown only now: give it to them yourself. They choose their own when they first sign in.
        </p>
      )}
      <ErrorLine>{error}</ErrorLine>
    </div>
  )
}
