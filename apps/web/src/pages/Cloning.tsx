import { useEffect, useState } from 'react'
import { api, ApiError } from '../api'
import { RecordHeader } from '../Record'
import CloneRefresh from './CloneRefresh'
import CloneRestore from './CloneRestore'

type Mode = 'test' | 'move'
interface Status {
  transferKey: boolean
  secretsKey: boolean
  backupKey: boolean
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api<Status>('/clones/status')
      .then(setStatus)
      .catch(() => setStatus(null))
  }, [])

  async function download() {
    setBusy(true)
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
      setBusy(false)
    }
  }

  const moveBlocked = mode === 'move' && status && !status.transferKey

  return (
    <section className="cloning">
      <RecordHeader
        title="Cloning"
        meta="Copy this whole workspace (setup, people, tickets, files and history) into a new workspace, here or on another FlowDesk."
        related={[
          { to: '/connections', label: 'Connections' },
          { to: '/config-sets', label: 'Config sets' },
        ]}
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
          <button type="button" disabled={busy || !!moveBlocked} onClick={download}>
            {busy ? 'Making the file…' : 'Download clone file'}
          </button>
        </div>
      </div>

      <CloneRestore />

      <CloneRefresh canBackUp={!!status?.backupKey} />
    </section>
  )
}
