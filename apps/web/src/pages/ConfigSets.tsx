import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, ApiError, formatDate } from '../api'
import { RecordHeader } from '../Record'
import { currentChanged, STATE_LABEL, type SetSummary } from '../configSets'
import { ErrorLine, Loading } from '../RecordParts'
import { ListTable, type Column } from '../ListTable'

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
        meta="Setup you change here (groups, categories, the catalog, SLAs, fields, access rules, list layouts, topics, menu sections and notification rules) is recorded in your current set. Export a complete set and retrieve it on another FlowDesk to move exactly those changes."
        related={[
          { to: '/connections', label: 'Connections' },
          { to: '/import', label: 'Import data' },
        ]}
      />

      <ErrorLine>{error}</ErrorLine>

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
        <Loading />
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
      {data && <SetTable sets={retrieved} />}
    </section>
  )
}

function SetTable({ sets, current }: { sets: SetSummary[]; current?: string }) {
  const columns: Column<SetSummary>[] = [
    {
      key: 'name',
      label: 'Set',
      render: (s) => (
        <>
          <Link to={`/config-sets/${s.id}`}>{s.name}</Link>
          {s.id === current && <span className="muted"> (your current set)</span>}
        </>
      ),
    },
    { key: 'state', label: 'State', render: (s) => STATE_LABEL[s.state] },
    { key: 'changes', label: 'Changes', className: 'qty', render: (s) => s.entries, sortValue: (s) => s.entries },
    { key: 'from', label: current ? 'Made by' : 'From', render: (s) => (current ? (s.createdBy ?? '') : `${s.sourceName}${s.signed ? '' : ' (unsigned)'}`) },
    { key: 'updated', label: 'Updated', className: 'when', render: (s) => formatDate(s.updatedAt), sortValue: (s) => s.updatedAt },
  ]
  return <ListTable list={current ? 'config-sets' : 'config-sets-retrieved'} columns={columns} rows={sets} rowKey={(s) => s.id} empty="No config sets yet" />
}
