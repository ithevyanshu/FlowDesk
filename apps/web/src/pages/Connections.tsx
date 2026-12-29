import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, formatDate } from '../api'
import { isOver, KIND_LABEL, type Connection, type PullKey, type PullKind } from '../connections'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import { ListTable, type Column } from '../ListTable'

const CONNECTIONS: Column<Connection>[] = [
  {
    key: 'name',
    label: 'Connection',
    render: (c) => (
      <>
        <Link to={`/connections/${c.id}`}>{c.name}</Link>
        <span className="meta">
          <span>{c.url}</span>
        </span>
      </>
    ),
  },
  { key: 'workspace', label: 'Workspace there', render: (c) => c.workspace },
  { key: 'kind', label: 'For', render: (c) => KIND_LABEL[c.kind] },
  { key: 'until', label: 'Key works until', className: 'when', render: (c) => (isOver(c.expiresAt) ? <span className="warn">Expired</span> : formatDate(c.expiresAt)), sortValue: (c) => c.expiresAt },
  { key: 'pulled', label: 'Last pulled', className: 'when', render: (c) => (c.lastPulledAt ? formatDate(c.lastPulledAt) : <span className="muted">Never</span>), sortValue: (c) => c.lastPulledAt },
]

/**
 * Moving things between two FlowDesks without carrying files: keys that let another one pull from
 * this workspace, and the ones this workspace pulls from.
 */
export default function Connections() {
  const [keys, setKeys] = useState<PullKey[] | null>(null)
  const [connections, setConnections] = useState<Connection[] | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(
    () =>
      Promise.all([api<PullKey[]>('/pull-keys').then(setKeys), api<Connection[]>('/connections').then(setConnections)])
        .then(() => setFailed(false))
        .catch(() => setFailed(true)),
    [],
  )
  useEffect(() => void load(), [load])

  return (
    <section className="connections">
      <RecordHeader
        title="Connections"
        meta="Pull config sets or a whole workspace straight from another FlowDesk, instead of downloading and uploading files. The other side makes a key; the side that pulls uses it."
        related={[
          { to: '/config-sets', label: 'Config sets' },
          { to: '/cloning', label: 'Cloning' },
        ]}
      />
      <ErrorLine>{failed ? 'Could not load the connections. Reload the page.' : ''}</ErrorLine>

      <h2>Pull from another FlowDesk</h2>
      {!connections && !failed && <Loading />}
      {connections && (
        <ListTable
          list="connections"
          columns={CONNECTIONS}
          rows={connections}
          rowKey={(c) => c.id}
          empty="No connections yet. Add one with a key an admin there gives you."
        />
      )}
      <AddConnection />

      <h2>Let another FlowDesk pull from here</h2>
      {keys && <Keys keys={keys} onChanged={load} />}
      <NewKey onMade={load} />
    </section>
  )
}

function AddConnection() {
  const navigate = useNavigate()
  const { busy, error, run } = useRun(() => {})
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body = { name: form.get('name'), url: form.get('url'), key: form.get('key') }
    void run(async () => {
      const made = await api<Connection>('/connections', { body })
      navigate(`/connections/${made.id}`)
    })
  }
  return (
    <form className="form clone-form" onSubmit={add}>
      <label>
        Name
        <input name="name" required minLength={2} maxLength={200} placeholder="Production" />
      </label>
      <label>
        Its address
        <input name="url" type="url" required maxLength={500} placeholder="https://desk.example.com" />
      </label>
      <label>
        Pull key
        <input name="key" type="password" required maxLength={200} autoComplete="off" />
        <span className="hint">An admin there makes it on their Connections page.</span>
      </label>
      <ErrorLine>{error}</ErrorLine>
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </div>
    </form>
  )
}

function Keys({ keys, onChanged }: { keys: PullKey[]; onChanged: () => void }) {
  const { busy, error, run } = useRun(onChanged)
  const remove = (key: PullKey) => {
    if (window.confirm(`Remove the key “${key.name}”? Whoever has it can’t pull from here any more.`)) void run(() => api(`/pull-keys/${key.id}`, { method: 'DELETE' }))
  }
  return (
    <>
      <ListTable
        list="pull-keys"
        columns={[
          { key: 'name', label: 'Key', render: (k) => k.name },
          { key: 'kind', label: 'For', render: (k) => `${KIND_LABEL[k.kind]}${k.maskText ? ', text blanked' : ''}` },
          { key: 'by', label: 'Made by', render: (k) => k.createdBy },
          { key: 'until', label: 'Works until', className: 'when', render: (k) => (isOver(k.expiresAt) ? <span className="muted">Expired</span> : formatDate(k.expiresAt)), sortValue: (k) => k.expiresAt },
          { key: 'used', label: 'Last used', className: 'when', render: (k) => (k.lastUsedAt ? formatDate(k.lastUsedAt) : <span className="muted">Never</span>), sortValue: (k) => k.lastUsedAt },
          {
            key: 'remove',
            label: 'Remove',
            action: true,
            render: (k) => (
              <button type="button" className="link" disabled={busy} onClick={() => remove(k)} aria-label={`Remove the key ${k.name}`}>
                Remove
              </button>
            ),
          },
        ]}
        rows={keys}
        rowKey={(k) => k.id}
        empty="No keys yet"
      />
      <ErrorLine>{error}</ErrorLine>
    </>
  )
}

const HOURS: { hours: number; label: string; kinds: PullKind[] }[] = [
  { hours: 1, label: '1 hour', kinds: ['config_sets', 'test', 'move'] },
  { hours: 24, label: '1 day', kinds: ['config_sets', 'test', 'move'] },
  { hours: 168, label: '7 days', kinds: ['config_sets', 'test'] },
  { hours: 720, label: '30 days', kinds: ['config_sets'] },
]
const KINDS: { kind: PullKind; note: string }[] = [
  { kind: 'config_sets', note: 'The complete config sets made here: setup, and no tickets or people.' },
  { kind: 'test', note: 'This whole workspace, with people renamed Person 1, Person 2… and no passwords.' },
  { kind: 'move', note: 'This whole workspace, everyone’s passwords and AI keys included.' },
]

function NewKey({ onMade }: { onMade: () => void }) {
  const [kind, setKind] = useState<PullKind>('config_sets')
  const [made, setMade] = useState<{ key: string; expiresAt: string } | null>(null)
  const [transferKey, setTransferKey] = useState(true)
  const { busy, error, run } = useRun(onMade)
  useEffect(() => {
    api<{ transferKey: boolean }>('/clones/status')
      .then((s) => setTransferKey(s.transferKey))
      .catch(() => {})
  }, [])
  const blocked = kind === 'move' && !transferKey
  function make(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const target = event.currentTarget
    const form = new FormData(target)
    setMade(null)
    void run(async () => {
      setMade(await api<{ key: string; expiresAt: string }>('/pull-keys', { body: { name: form.get('name'), kind, maskText: form.has('maskText'), hours: Number(form.get('hours')) } }))
      target.reset()
    })
  }
  return (
    <>
      {made && (
        <div role="status" className="clone-report">
          <p>
            Give the other admin this key and this address, <strong>{window.location.origin}</strong>. The key is shown only now, and works until {formatDate(made.expiresAt)}.
          </p>
          <p>
            <code className="pull-key">{made.key}</code>
          </p>
          <p className="muted">Anyone who has it can pull what it’s for. Remove it here as soon as you’re done.</p>
        </div>
      )}
      <form className="form clone-form" onSubmit={make}>
        <label>
          Who it’s for
          <input name="name" required minLength={2} maxLength={200} placeholder="Our test server" />
        </label>
        <fieldset className="clone-modes">
          <legend>What it lets them pull</legend>
          {KINDS.map((k) => (
            <label key={k.kind} className="check">
              <input type="radio" name="kind" checked={kind === k.kind} onChange={() => setKind(k.kind)} />
              <span>
                <strong>{KIND_LABEL[k.kind]}.</strong> {k.note}
              </span>
            </label>
          ))}
        </fieldset>
        {kind === 'test' && (
          <label className="check">
            <input name="maskText" type="checkbox" />
            Also blank ticket titles, descriptions and comments, and leave files out
          </label>
        )}
        {blocked && <p className="muted">Moving needs TRANSFER_KEY set on this server and the other one: the copy holds everyone’s passwords, so it’s always encrypted.</p>}
        <label>
          Works for
          <select name="hours" key={kind} defaultValue={24}>
            {HOURS.filter((h) => h.kinds.includes(kind)).map((h) => (
              <option key={h.hours} value={h.hours}>
                {h.label}
              </option>
            ))}
          </select>
        </label>
        <ErrorLine>{error}</ErrorLine>
        <div className="actions">
          <button type="submit" disabled={busy || blocked}>
            Make a key
          </button>
        </div>
      </form>
    </>
  )
}
