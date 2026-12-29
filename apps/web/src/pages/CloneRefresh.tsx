import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, formatDate } from '../api'
import type { Connection } from '../connections'
import { ErrorLine } from '../RecordParts'
import { ListTable } from '../ListTable'

interface Backup {
  id: string
  replacedBy: string
  sizeBytes: number
  createdAt: string
  expiresAt: string
  undoneAt: string | null
  createdBy: string | null
  canUndo: boolean
}
interface Refreshed {
  counts: Record<string, number>
  kept: { people: number; agentKeys: number; branding: boolean }
  backup: { id: string; expiresAt: string }
  notes: string[]
}

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

/**
 * Refreshing this workspace from a clone, such as a test workspace from production: everything in
 * it is replaced but what's kept, after a backup that undo puts back for 7 days. The clone is a
 * file, or pulled straight from the FlowDesk of a connection.
 */
export default function CloneRefresh({ canBackUp, connection, onPulled }: { canBackUp: boolean; connection?: Connection; onPulled?: () => void }) {
  const [workspace, setWorkspace] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [keep, setKeep] = useState({ keepAdmins: true, keepAgentKeys: true, keepBranding: true })
  const [trust, setTrust] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<Refreshed | null>(null)
  const [backups, setBackups] = useState<Backup[]>([])
  const [undoing, setUndoing] = useState<string | null>(null)
  const [undoConfirm, setUndoConfirm] = useState('')
  const [undone, setUndone] = useState('')

  const fetchBackups = useCallback(() => api<Backup[]>('/clones/backups'), [])
  useEffect(() => {
    api<{ name: string }>('/organisation')
      .then((o) => setWorkspace(o.name))
      .catch(() => undefined)
    fetchBackups()
      .then(setBackups)
      .catch(() => undefined)
  }, [fetchBackups])

  async function refresh(e: React.FormEvent) {
    e.preventDefault()
    if (!file && !connection) return
    setBusy(true)
    setError('')
    setDone(null)
    setUndone('')
    let body: object
    if (file) {
      const form = new FormData()
      form.append('file', file)
      form.append('confirm', confirm)
      form.append('trust', String(trust))
      for (const [k, v] of Object.entries(keep)) form.append(k, String(v))
      body = form
    } else body = { confirm, trust, ...keep }
    try {
      setDone(await api<Refreshed>(connection ? `/connections/${connection.id}/refresh` : '/clones/refresh', { body }))
      setFile(null)
      onPulled?.()
      setConfirm('')
      setBackups(await fetchBackups())
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not refresh the workspace.')
    } finally {
      setBusy(false)
    }
  }

  async function undo(e: React.FormEvent) {
    e.preventDefault()
    if (!undoing) return
    setBusy(true)
    setError('')
    try {
      const res = await api<{ replacedBy: string }>(`/clones/backups/${undoing}/undo`, { body: { confirm: undoConfirm } })
      setUndone(`The workspace is back as it was before ${res.replacedBy} replaced it.`)
      setDone(null)
      setUndoing(null)
      setUndoConfirm('')
      setBackups(await fetchBackups())
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not undo the refresh.')
    } finally {
      setBusy(false)
    }
  }

  const tick = (key: keyof typeof keep) => (e: React.ChangeEvent<HTMLInputElement>) => setKeep({ ...keep, [key]: e.target.checked })

  return (
    <>
      <h2>{connection ? 'Refresh this workspace from it' : 'Refresh this workspace from a clone'}</h2>
      <form className="form clone-form" onSubmit={refresh}>
        <p className="muted">
          Everything in {workspace || 'this workspace'} is replaced by the clone: setup, people, tickets, files and history. Use it to bring a test workspace up to
          date with production. A backup is taken first, and you can undo the refresh for 7 days.
        </p>
        {!canBackUp && <p className="muted">Refreshing needs SECRETS_KEY set on this server: the backup holds everyone’s passwords, so it’s always encrypted.</p>}
        {!connection && <label>
          Clone file (.flowdesk-clone)
          <input type="file" accept=".flowdesk-clone" onClick={(e) => (e.currentTarget.value = '')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>}
        <fieldset>
          <legend>Keep from this workspace</legend>
          <label className="check">
            <input type="checkbox" checked={keep.keepAdmins} onChange={tick('keepAdmins')} />
            Its admins, with their passwords and sign-ins (you’re always kept)
          </label>
          <label className="check">
            <input type="checkbox" checked={keep.keepAgentKeys} onChange={tick('keepAgentKeys')} />
            Its AI agents’ keys, for agents of the same name in the clone
          </label>
          <label className="check">
            <input type="checkbox" checked={keep.keepBranding} onChange={tick('keepBranding')} />
            Its logo, brand name, plan and rate limits
          </label>
        </fieldset>
        <label className="check">
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          {connection ? 'I trust this FlowDesk, even if what it sends isn’t encrypted with this server’s transfer key' : 'I trust where this file came from, even if it isn’t encrypted with this server’s transfer key'}
        </label>
        <label>
          <span>
            Type {workspace ? <strong>{workspace}</strong> : 'the workspace’s name'} to confirm
          </span>
          <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
        </label>
        <div className="actions">
          <button type="submit" className="danger" disabled={(!file && !connection) || !canBackUp || !workspace || confirm.trim() !== workspace.trim() || busy}>
            {busy && !undoing ? (connection ? 'Pulling and refreshing…' : 'Refreshing…') : 'Replace this workspace'}
          </button>
        </div>
      </form>

      {done && (
        <div role="status" className="clone-report">
          <p>
            <strong>{workspace}</strong> is refreshed: {done.counts.tickets ?? 0} tickets and {done.counts.users ?? 0} people came in;{' '}
            {done.kept.people} {done.kept.people === 1 ? 'person was' : 'people were'} kept. Undo it any time before {formatDate(done.backup.expiresAt)}.
          </p>
          {done.notes.map((n) => (
            <p key={n}>{n}</p>
          ))}
          <p className="muted">Reload the page to see the refreshed workspace everywhere.</p>
        </div>
      )}
      {undone && (
        <div role="status" className="clone-report">
          <p>{undone}</p>
        </div>
      )}
      <ErrorLine>{error}</ErrorLine>

      {backups.length > 0 && (
        <>
          <h2>Backups from refreshes</h2>
          <ListTable
            list="clone-backups"
            columns={[
              { key: 'taken', label: 'Taken', className: 'when', render: (b) => formatDate(b.createdAt), sortValue: (b) => b.createdAt },
              { key: 'replaced', label: 'Replaced by', render: (b) => b.replacedBy },
              { key: 'by', label: 'By', render: (b) => b.createdBy ?? 'Someone no longer here' },
              { key: 'size', label: 'Size', className: 'qty', render: (b) => size(b.sizeBytes), sortValue: (b) => b.sizeBytes },
              {
                key: 'undo',
                label: 'Undo',
                action: true,
                render: (b) =>
                  b.undoneAt ? (
                    `Put back ${formatDate(b.undoneAt)}`
                  ) : b.canUndo ? (
                    <button type="button" className="danger" disabled={busy} onClick={() => setUndoing(b.id)}>
                      Undo refresh
                    </button>
                  ) : (
                    `Until ${formatDate(b.expiresAt)}`
                  ),
              },
            ]}
            rows={backups}
            rowKey={(b) => b.id}
          />
          {undoing && (
            <form className="form clone-form" onSubmit={undo}>
              <p>
                Undoing puts back the workspace as it was before the refresh, with the same records, people and files. What’s been done in it since the refresh is
                lost.
              </p>
              <label>
                <span>
                  Type <strong>{workspace}</strong> to confirm
                </span>
                <input value={undoConfirm} onChange={(e) => setUndoConfirm(e.target.value)} autoComplete="off" />
              </label>
              <div className="actions">
                <button type="button" onClick={() => setUndoing(null)}>
                  Cancel
                </button>
                <button type="submit" className="danger" disabled={undoConfirm.trim() !== workspace.trim() || busy}>
                  {busy ? 'Putting it back…' : 'Undo the refresh'}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </>
  )
}
