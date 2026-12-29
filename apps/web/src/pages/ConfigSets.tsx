import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, ApiError, formatDate } from '../api'
import { RecordHeader } from '../Record'
import { currentChanged, STATE_LABEL, type SetSummary } from '../configSets'

/**
 * Config sets: setup changes recorded as admins make them, to move to another instance as a file;
 * and sets retrieved from other instances, to preview and commit here.
 */
export default function ConfigSets() {
  const navigate = useNavigate()
  const [data, setData] = useState<{ sets: SetSummary[]; current: string } | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [file, setFile] = useState<{ name: string; content: string } | null>(null)
  const [trust, setTrust] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = () =>
    api<{ sets: SetSummary[]; current: string }>('/config-sets')
      .then(setData)
      .catch(() => setError('Could not load config sets.'))
  useEffect(() => {
    void load()
  }, [])

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    try {
      const set = await api<{ id: string }>('/config-sets', { body: { name } })
      currentChanged()
      navigate(`/config-sets/${set.id}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not make the set.')
    }
  }

  async function retrieve() {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const set = await api<{ id: string }>('/config-sets/retrieve', { body: { content: file.content, trust } })
      navigate(`/config-sets/${set.id}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not read the file.')
    } finally {
      setBusy(false)
    }
  }

  const local = data?.sets.filter((s) => !s.sourceName) ?? []
  const retrieved = data?.sets.filter((s) => s.sourceName) ?? []

  return (
    <section className="config-sets">
      <RecordHeader
        title="Config sets"
        meta="Setup you change here (groups, categories, the catalog, SLAs, fields, access rules, list layouts and topics) is recorded in your current set. Export a complete set and retrieve it on another FlowDesk to move exactly those changes."
        related={[
          { to: '/connections', label: 'Connections' },
          { to: '/import', label: 'Import data' },
        ]}
      />

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      <form className="form config-new" onSubmit={create}>
        <label>
          New set
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="What it changes, such as VPN catalog item" maxLength={200} />
        </label>
        <div className="actions">
          <button type="submit" disabled={name.trim().length < 2}>
            Make it and record into it
          </button>
        </div>
      </form>

      <h2>Made here</h2>
      {data === null ? (
        <p className="muted">Loading…</p>
      ) : (
        <SetTable sets={local} current={data.current} />
      )}

      <h2>From other instances</h2>
      <div className="form config-retrieve">
        <label>
          Config set file (.configset.json)
          <input
            type="file"
            accept=".json,application/json"
            onClick={(e) => (e.currentTarget.value = '')}
            onChange={async (e) => {
              const chosen = e.target.files?.[0]
              setFile(chosen ? { name: chosen.name, content: await chosen.text() } : null)
            }}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          I trust where this file came from, even if it isn’t signed with this instance’s transfer key
        </label>
        <p className="muted">Retrieving changes nothing yet: you see what each change would do first.</p>
        <div className="actions">
          <button type="button" disabled={!file || busy} onClick={retrieve}>
            {busy ? 'Reading…' : 'Retrieve'}
          </button>
        </div>
      </div>
      {data && retrieved.length > 0 && <SetTable sets={retrieved} />}
    </section>
  )
}

function SetTable({ sets, current }: { sets: SetSummary[]; current?: string }) {
  if (!sets.length) return <p className="muted">None yet.</p>
  return (
    <table className="tickets admin">
      <thead>
        <tr>
          <th>Set</th>
          <th>State</th>
          <th>Changes</th>
          <th>{current ? 'Made by' : 'From'}</th>
          <th>Updated</th>
        </tr>
      </thead>
      <tbody>
        {sets.map((s) => (
          <tr key={s.id}>
            <td>
              <Link to={`/config-sets/${s.id}`}>{s.name}</Link>
              {s.id === current && <span className="muted"> (your current set)</span>}
            </td>
            <td>{STATE_LABEL[s.state]}</td>
            <td>{s.entries}</td>
            <td>{current ? (s.createdBy ?? '') : `${s.sourceName}${s.signed ? '' : ' (unsigned)'}`}</td>
            <td>{formatDate(s.updatedAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
