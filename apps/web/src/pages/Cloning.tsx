import { useEffect, useState } from 'react'
import { api, ApiError } from '../api'
import { RecordHeader } from '../Record'
import CloneRefresh from './CloneRefresh'

type Mode = 'test' | 'move'
interface Status {
  transferKey: boolean
  secretsKey: boolean
  backupKey: boolean
}
interface Report {
  name: string
  mode: Mode
  masked: boolean
  counts: Record<string, number>
  files: number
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
  activities: 'activities',
  ticket_comments: 'comments',
  attachments: 'files',
}

/**
 * Cloning: this whole workspace (setup, people, tickets, files, history) as a file, and a new
 * workspace from such a file. Two kinds: a masked copy to test with, or a move to another server
 * with everyone's passwords.
 */
export default function Cloning() {
  const [status, setStatus] = useState<Status | null>(null)
  const [mode, setMode] = useState<Mode>('test')
  const [maskText, setMaskText] = useState(false)
  const [busy, setBusy] = useState<'export' | 'restore' | null>(null)
  const [error, setError] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [trust, setTrust] = useState(false)
  const [admin, setAdmin] = useState({ name: '', email: '', password: '' })
  const [report, setReport] = useState<Report | null>(null)

  useEffect(() => {
    api<Status>('/clones/status')
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [])

  async function download() {
    setBusy('export')
    setError('')
    try {
      const res = await fetch(`/api/clones/export?mode=${mode}&maskText=${mode === 'test' && maskText}`, { credentials: 'same-origin' })
      if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => ({}))) as { message?: string }).message ?? 'Could not make the clone.')
      const filename = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'workspace.flowdesk-clone'
      const url = URL.createObjectURL(await res.blob())
      Object.assign(document.createElement('a'), { href: url, download: filename }).click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not make the clone.')
    } finally {
      setBusy(null)
    }
  }

  async function restore(e: React.FormEvent) {
    e.preventDefault()
    if (!file) return
    setBusy('restore')
    setError('')
    setReport(null)
    const form = new FormData()
    form.append('file', file)
    form.append('name', name)
    form.append('trust', String(trust))
    if (admin.email) {
      form.append('adminName', admin.name)
      form.append('adminEmail', admin.email)
      form.append('adminPassword', admin.password)
    }
    try {
      setReport(await api<Report>('/clones/restore', { body: form }))
      setFile(null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not restore the clone.')
    } finally {
      setBusy(null)
    }
  }

  const moveBlocked = mode === 'move' && status && !status.transferKey

  return (
    <section className="cloning">
      <RecordHeader
        title="Cloning"
        meta="Copy this whole workspace (setup, people, tickets, files and history) into a new workspace, here or on another FlowDesk."
        related={[{ to: '/config-sets', label: 'Config sets' }]}
      />

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      <h2>Make a clone of this workspace</h2>
      <div className="form clone-form">
        <fieldset className="clone-modes">
          <legend>What it’s for</legend>
          <label className="check">
            <input type="radio" name="mode" checked={mode === 'test'} onChange={() => setMode('test')} />
            <span>
              <strong>A copy to test with.</strong> People become Person 1, Person 2… with no passwords, everywhere their names and emails appear.
            </span>
          </label>
          <label className="check">
            <input type="radio" name="mode" checked={mode === 'move'} onChange={() => setMode('move')} />
            <span>
              <strong>Moving to another server.</strong> Everything comes along, passwords and AI keys included, so people sign in there as they do here.
            </span>
          </label>
        </fieldset>
        {mode === 'test' && (
          <label className="check">
            <input type="checkbox" checked={maskText} onChange={(e) => setMaskText(e.target.checked)} />
            Also blank ticket titles, descriptions and comments, and leave files out
          </label>
        )}
        {moveBlocked && <p className="muted">Moving needs TRANSFER_KEY set on this server and the other one: the file holds everyone’s passwords, so it’s always encrypted.</p>}
        <p className="muted">The file holds this workspace’s data{mode === 'move' ? ', personal data and passwords included' : ''}. Keep it as safe as the workspace itself.</p>
        <div className="actions">
          <button type="button" disabled={!!busy || !!moveBlocked} onClick={download}>
            {busy === 'export' ? 'Making the file…' : 'Download clone file'}
          </button>
        </div>
      </div>

      <h2>Make a new workspace from a clone</h2>
      <form className="form clone-form" onSubmit={restore}>
        <label>
          Clone file (.flowdesk-clone)
          <input type="file" accept=".flowdesk-clone" onClick={(e) => (e.currentTarget.value = '')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label>
          Name of the new workspace
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder="Such as Hashorn (test)" />
        </label>
        <fieldset>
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
        </fieldset>
        <label className="check">
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          I trust where this file came from, even if it isn’t encrypted with this server’s transfer key
        </label>
        <p className="muted">This workspace isn’t changed: the clone becomes a new workspace beside it. Nobody is emailed.</p>
        <div className="actions">
          <button type="submit" disabled={!file || name.trim().length < 2 || !!busy}>
            {busy === 'restore' ? 'Restoring…' : 'Make the workspace'}
          </button>
        </div>
      </form>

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

      <CloneRefresh canBackUp={!!status?.backupKey} />
    </section>
  )
}
