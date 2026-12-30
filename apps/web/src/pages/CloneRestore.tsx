import { useState } from 'react'
import { api, ApiError } from '../api'
import type { Connection } from '../connections'
import { ErrorLine } from '../RecordParts'

interface Report {
  name: string
  masked: boolean
  counts: Record<string, number>
  notes: string[]
}

const COUNT_LABEL: Record<string, string> = {
  users: 'people',
  groups: 'groups',
  categories: 'categories',
  catalog_items: 'catalog items',
  kb_articles: 'articles',
  tickets: 'tickets',
  subtasks: 'subtasks',
  problems: 'problems',
  changes: 'changes',
  assets: 'assets',
  companies: 'companies',
  contacts: 'contacts',
  deals: 'deals',
  sales_documents: 'quotes and invoices',
  sales_payments: 'payments',
  activities: 'activities',
  ticket_comments: 'comments',
  attachments: 'files',
}

/** A new workspace from a clone: a file, or pulled straight from the FlowDesk of a connection. */
export default function CloneRestore({ connection, onPulled }: { connection?: Connection; onPulled?: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [trust, setTrust] = useState(false)
  const [admin, setAdmin] = useState({ name: '', email: '', password: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState<Report | null>(null)

  async function restore(e: React.FormEvent) {
    e.preventDefault()
    if (!file && !connection) return
    setBusy(true)
    setError('')
    setReport(null)
    let body: object
    if (file) {
      const form = new FormData()
      form.append('file', file)
      form.append('name', name)
      form.append('trust', String(trust))
      if (admin.email) {
        form.append('adminName', admin.name)
        form.append('adminEmail', admin.email)
        form.append('adminPassword', admin.password)
      }
      body = form
    } else body = { name, trust, ...(admin.email && { admin }) }
    try {
      setReport(await api<Report>(connection ? `/connections/${connection.id}/restore` : '/clones/restore', { body }))
      setFile(null)
      onPulled?.()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not restore the clone.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2>{connection ? 'Make a new workspace from it' : 'Make a new workspace from a clone'}</h2>
      <form className="form clone-form" onSubmit={restore}>
        {!connection && (
          <label>
            Clone file (.flowdesk-clone)
            <input type="file" accept=".flowdesk-clone" onClick={(e) => (e.currentTarget.value = '')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        )}
        <label>
          Name of the new workspace
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder="Such as Hashorn (test)" />
        </label>
        {connection?.kind !== 'move' && <fieldset>
          <legend>Who signs in to a test copy</legend>
          <p className="muted">A test copy’s people have no passwords. Give an admin for it, with an email that has no account here yet. A moved workspace doesn’t need one.</p>
          <div className="clone-admin">
            <label>
              Name
              <input value={admin.name} onChange={(e) => setAdmin({ ...admin, name: e.target.value })} autoComplete="off" />
            </label>
            <label>
              Email
              <input type="email" value={admin.email} onChange={(e) => setAdmin({ ...admin, email: e.target.value })} autoComplete="off" />
            </label>
            <label>
              Password (12 characters or more)
              <input type="password" value={admin.password} onChange={(e) => setAdmin({ ...admin, password: e.target.value })} autoComplete="new-password" />
            </label>
          </div>
        </fieldset>}
        <label className="check">
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          {connection ? 'I trust this FlowDesk, even if what it sends isn’t encrypted with this server’s transfer key' : 'I trust where this file came from, even if it isn’t encrypted with this server’s transfer key'}
        </label>
        <p className="muted">This workspace isn’t changed: the clone becomes a new workspace beside it. Nobody is emailed.</p>
        <div className="actions">
          <button type="submit" disabled={(!file && !connection) || name.trim().length < 2 || busy}>
            {busy ? (connection ? 'Pulling and restoring…' : 'Restoring…') : 'Make the workspace'}
          </button>
        </div>
      </form>

      <ErrorLine>{error}</ErrorLine>

      {report && (
        <div role="status" className="clone-report">
          <p>
            <strong>{report.name}</strong> is ready
            {report.masked ? ', with people masked' : ''}:{' '}
            {Object.entries(COUNT_LABEL)
              .filter(([k]) => report.counts[k])
              .map(([k, label]) => `${report.counts[k]} ${label}`)
              .join(', ')}
            .
          </p>
          {report.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
          <p className="muted">Sign out and sign in with an account of the new workspace to open it.</p>
        </div>
      )}
    </>
  )
}
