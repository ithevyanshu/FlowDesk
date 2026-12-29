import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, ApiError, formatDate } from '../api'
import { STATE_LABEL, type SetState } from '../configSets'
import { isOver, KIND_LABEL, type Connection } from '../connections'
import { RecordHeader } from '../Record'
import { ErrorLine, useRun } from '../RecordParts'
import CloneRefresh from './CloneRefresh'
import CloneRestore from './CloneRestore'

/** One FlowDesk this workspace pulls from, with what its key lets you pull. */
export default function ConnectionDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [connection, setConnection] = useState<Connection | null>(null)
  const [error, setError] = useState('')
  const [canBackUp, setCanBackUp] = useState(false)
  const removing = useRun(() => navigate('/connections'))
  const load = useCallback(
    () =>
      api<Connection>(`/connections/${id}`)
        .then(setConnection)
        .catch((e) => setError(e instanceof ApiError && e.status === 404 ? 'No such connection.' : 'Could not load the connection.')),
    [id],
  )
  useEffect(() => {
    void load()
    api<{ backupKey: boolean }>('/clones/status')
      .then((s) => setCanBackUp(s.backupKey))
      .catch(() => {})
  }, [load])

  const remove = () => {
    if (window.confirm(`Remove “${connection?.name}”? What you’ve pulled stays. To pull again you’d need a new key.`)) void removing.run(() => api(`/connections/${id}`, { method: 'DELETE' }))
  }
  if (!connection)
    return (
      <section className="connections">
        <RecordHeader back={{ to: '/connections', label: 'Connections' }} title="Connection" />
        {error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>}
      </section>
    )
  const over = isOver(connection.expiresAt)
  return (
    <section className="connections">
      <RecordHeader
        back={{ to: '/connections', label: 'Connections' }}
        title={connection.name}
        meta={
          <span className="meta-parts">
            <span>{connection.workspace}</span>
            <span>{connection.url}</span>
            <span>
              {KIND_LABEL[connection.kind]}
              {connection.maskText && ', text blanked'}
            </span>
            <span>{over ? 'Key expired' : `Key works until ${formatDate(connection.expiresAt)}`}</span>
          </span>
        }
        actions={
          <button type="button" className="secondary danger" disabled={removing.busy} onClick={remove}>
            Remove
          </button>
        }
      />
      <ErrorLine>{removing.error}</ErrorLine>
      {over ? (
        <p className="notice">This key has expired. Ask an admin there for a new one, then add the connection again.</p>
      ) : connection.kind === 'config_sets' ? (
        <Sets connection={connection} />
      ) : (
        <>
          <p className="muted">FlowDesk there makes a copy of {connection.workspace} as it is when you start. A big workspace can take a few minutes: keep this page open.</p>
          <CloneRestore connection={connection} onPulled={load} />
          <CloneRefresh canBackUp={canBackUp} connection={connection} onPulled={load} />
        </>
      )}
    </section>
  )
}

interface RemoteSet {
  id: string
  name: string
  description: string
  entries: number
  completedAt: string | null
  here: { id: string; state: SetState } | null
}

function Sets({ connection }: { connection: Connection }) {
  const navigate = useNavigate()
  const [sets, setSets] = useState<RemoteSet[] | null>(null)
  const [failed, setFailed] = useState('')
  const [trust, setTrust] = useState(false)
  const { busy, error, run } = useRun(() => {})
  useEffect(() => {
    api<RemoteSet[]>(`/connections/${connection.id}/config-sets`)
      .then(setSets)
      .catch((e) => setFailed(e instanceof ApiError ? e.message : 'Could not ask the other FlowDesk.'))
  }, [connection.id])
  const retrieve = (set: RemoteSet) =>
    run(async () => {
      const made = await api<{ id: string }>(`/connections/${connection.id}/config-sets/${set.id}/retrieve`, { body: { trust } })
      navigate(`/config-sets/${made.id}`)
    })
  return (
    <>
      <h2>Complete config sets there</h2>
      <ErrorLine>{failed || error}</ErrorLine>
      {!failed && sets === null && <p className="muted">Asking {connection.url}…</p>}
      {sets?.length === 0 && <p className="muted">None yet. A set shows here once it’s marked Complete there.</p>}
      {sets && sets.length > 0 && (
        <>
          <p className="muted">Retrieving changes nothing yet: you see what each change would do first.</p>
          <label className="check">
            <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />I trust this FlowDesk, even if its sets aren’t signed with this server’s transfer key
          </label>
          <table className="tickets admin">
            <thead>
              <tr>
                <th>Set</th>
                <th>Changes</th>
                <th>Completed</th>
                <th>Here</th>
                <th>Pull</th>
              </tr>
            </thead>
            <tbody>
              {sets.map((s) => (
                <tr key={s.id}>
                  <td>
                    {s.name}
                    {s.description && (
                      <span className="meta">
                        <span>{s.description}</span>
                      </span>
                    )}
                  </td>
                  <td>{s.entries}</td>
                  <td>{s.completedAt ? formatDate(s.completedAt) : ''}</td>
                  <td>{s.here ? <Link to={`/config-sets/${s.here.id}`}>{STATE_LABEL[s.here.state]}</Link> : <span className="muted">Not yet</span>}</td>
                  <td>
                    <button type="button" className="secondary small" disabled={busy} onClick={() => void retrieve(s)} aria-label={`Retrieve ${s.name}`}>
                      {s.here ? 'Retrieve again' : 'Retrieve'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  )
}
