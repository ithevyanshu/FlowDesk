import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, formatDate } from '../api'
import { RecordHeader } from '../Record'
import { currentChanged, STATE_LABEL, type SetState, type SetSummary } from '../configSets'
import { ErrorLine, Loading } from '../RecordParts'
import { ListTable, type Column } from '../ListTable'

interface Entry {
  id: string
  table: string
  label: string
  op: 'upsert' | 'delete'
  name: string
  actorName: string
  reason: string | null
  updatedAt: string
}
interface FullSet {
  id: string
  name: string
  description: string
  state: SetState
  isDefault: boolean
  sourceName: string | null
  signed: boolean
  committedAt: string | null
  committedRows: number
  entries: Entry[]
}
type Result = 'create' | 'update' | 'delete' | 'unchanged' | 'conflict' | 'missing' | 'blocked'
interface Row {
  entryId: string
  label: string
  name: string
  reason: string | null
  result: Result
  message: string
  choice: 'take' | 'skip' | null
  action: 'apply' | 'skip' | 'choose'
}
const RESULT_LABEL: Record<Result, string> = {
  create: 'Create',
  update: 'Update',
  delete: 'Delete',
  unchanged: 'No change',
  conflict: 'Conflict',
  missing: 'Missing reference',
  blocked: 'Can’t be applied',
}
const ACTION_LABEL = { apply: 'Apply', skip: 'Skip', choose: 'You choose' }

/** One config set: its recorded changes (made here), or its preview and commit (retrieved). */
export default function ConfigSetDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [set, setSet] = useState<FullSet | null>(null)
  const [current, setCurrent] = useState<string | null>(null)
  const [others, setOthers] = useState<SetSummary[]>([])
  const [preview, setPreview] = useState<{ rows: Row[]; ready: boolean } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  interface Loaded {
    set: FullSet
    current: string | null
    others: SetSummary[]
    preview: { rows: Row[]; ready: boolean } | null
  }
  const show = (d: Loaded) => {
    setSet(d.set)
    setCurrent(d.current)
    setOthers(d.others)
    setPreview(d.preview)
  }
  const failed = (e: unknown) => setError(e instanceof ApiError ? e.message : 'Could not load the set.')
  const load = () => fetchSet(id!).then(show).catch(failed)
  useEffect(() => {
    fetchSet(id!).then(show).catch(failed)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  /** Runs a change, shows its error if it fails, and loads the set again. */
  async function act(fn: () => Promise<unknown>, done = '') {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
      setNotice(done)
      await load()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That didn’t work. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function download() {
    setError('')
    const res = await fetch(`/api/config-sets/${id}/export`, { credentials: 'include' })
    if (!res.ok) return setError(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? 'Could not export the set.')
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'config-set.json'
    const url = URL.createObjectURL(await res.blob())
    const a = Object.assign(document.createElement('a'), { href: url, download: name })
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!set) {
    return error ? (
      <ErrorLine>{error}</ErrorLine>
    ) : (
      <Loading />
    )
  }

  const local = !set.sourceName
  const state = (s: SetState) => act(() => api(`/config-sets/${id}`, { method: 'PATCH', body: { state: s } }).then(currentChanged))
  const waiting = preview?.rows.filter((r) => r.action === 'choose').length ?? 0
  const applying = preview?.rows.filter((r) => r.action === 'apply').length ?? 0

  const moveColumn: Column<FullSet['entries'][number]> = {
    key: 'move',
    label: 'Move or remove',
    action: true,
    className: 'config-entry-actions',
    render: (e) => (
      <>
        {others.length > 0 && (
          <select
            aria-label={`Move ${e.name} to another set`}
            value=""
            disabled={busy}
            onChange={(ev) => ev.target.value && act(() => api(`/config-sets/${id}/move`, { body: { entryIds: [e.id], to: ev.target.value } }), `Moved ${e.name}.`)}
          >
            <option value="">Move to…</option>
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="link" disabled={busy} onClick={() => act(() => api(`/config-sets/${id}/entries/${e.id}`, { method: 'DELETE' }), `Removed ${e.name} from the set. The change itself stays.`)}>
          Remove
        </button>
      </>
    ),
  }

  return (
    <section className="config-set">
      <RecordHeader
        back={{ to: '/config-sets', label: 'Config sets' }}
        title={set.name}
        meta={
          local
            ? `${STATE_LABEL[set.state]}${set.id === current ? '. Your setup changes are recorded here.' : ''}`
            : `${STATE_LABEL[set.state]}. From ${set.sourceName}, ${set.signed ? 'signed with this instance’s transfer key' : 'unsigned'}.`
        }
      />
      {set.description && <p>{set.description}</p>}

      <ErrorLine>{error}</ErrorLine>
      {notice && <p role="status">{notice}</p>}

      {local && (
        <div className="actions config-actions">
          {set.state === 'in_progress' && set.id !== current && (
            <button type="button" disabled={busy} onClick={() => act(() => api('/config-sets/current', { method: 'PUT', body: { setId: set.id } }).then(currentChanged))}>
              Record into this set
            </button>
          )}
          {set.state === 'in_progress' && !set.isDefault && (
            <button type="button" className="secondary" disabled={busy || set.entries.length === 0} onClick={() => state('complete')}>
              Mark complete
            </button>
          )}
          {set.state === 'complete' && (
            <>
              <button type="button" disabled={busy} onClick={download}>
                Export file
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    const copy = await api<{ id: string }>(`/config-sets/${id}`, { method: 'PATCH', body: { state: 'in_progress' } })
                    currentChanged()
                    navigate(`/config-sets/${copy.id}`)
                  })
                }
              >
                Reopen as a copy
              </button>
            </>
          )}
          {!set.isDefault && set.state !== 'ignore' && (
            <button type="button" className="secondary" disabled={busy} onClick={() => state('ignore')}>
              Ignore
            </button>
          )}
          {set.state === 'ignore' && (
            <>
              <button type="button" className="secondary" disabled={busy} onClick={() => state('in_progress')}>
                Back in progress
              </button>
              <button type="button" className="secondary" disabled={busy} onClick={() => act(() => api(`/config-sets/${id}`, { method: 'DELETE' }).then(() => navigate('/config-sets')))}>
                Delete set
              </button>
            </>
          )}
        </div>
      )}

      {local && (
        <>
          <h2>Changes</h2>
          {set.entries.length === 0 ? (
            <p className="empty">Nothing recorded yet. Change setup while this set is current and it appears here.</p>
          ) : (
            <ListTable
              list="config-set-changes"
              columns={[
                { key: 'record', label: 'Record', render: (e) => e.name },
                { key: 'kind', label: 'Kind', render: (e) => e.label },
                { key: 'change', label: 'Change', render: (e) => (e.op === 'delete' ? 'Deleted' : 'Made or changed') },
                { key: 'by', label: 'By', render: (e) => e.actorName },
                { key: 'when', label: 'When', className: 'when', render: (e) => formatDate(e.updatedAt), sortValue: (e) => e.updatedAt },
                ...(set.state === 'in_progress' ? [moveColumn] : []),
              ]}
              rows={set.entries}
              rowKey={(e) => e.id}
            />
          )}
        </>
      )}

      {preview && (
        <>
          <h2>What committing will do</h2>
          <p role="status">
            {applying} {applying === 1 ? 'change' : 'changes'} to apply
            {waiting > 0 && `, ${waiting} waiting for your choice`}. Nothing has changed yet.
          </p>
          <ListTable
            list="config-set-preview"
            columns={[
              { key: 'record', label: 'Record', render: (r) => r.name },
              { key: 'kind', label: 'Kind', render: (r) => r.label },
              { key: 'result', label: 'Result', render: (r) => RESULT_LABEL[r.result] },
              { key: 'note', label: 'Note', render: (r) => [r.message, r.reason].filter(Boolean).join('. ') },
              {
                key: 'action',
                label: 'Commit will',
                action: true,
                render: (r) => (
                  <select
                    aria-label={`What to do with ${r.name}`}
                    value={r.choice ?? ''}
                    disabled={busy}
                    onChange={(ev) => act(() => api(`/config-sets/${id}/entries/${r.entryId}/choice`, { method: 'PUT', body: { choice: ev.target.value || null } }))}
                  >
                    <option value="">{r.result === 'conflict' || r.action === 'choose' ? 'Choose…' : ACTION_LABEL[r.action]}</option>
                    {r.result === 'conflict' && <option value="take">Take the set’s version</option>}
                    <option value="skip">Skip it{r.result === 'conflict' ? ' (keep this instance’s)' : ''}</option>
                  </select>
                ),
              },
            ]}
            rows={preview.rows}
            rowKey={(r) => r.entryId}
            rowClassName={(r) => (r.action === 'choose' ? 'config-waiting' : undefined)}
          />
          <div className="actions">
            <button type="button" disabled={busy || !preview.ready || applying === 0} onClick={() => act(() => api(`/config-sets/${id}/commit`, { method: 'POST' }), 'Committed.')}>
              {busy ? 'Working…' : waiting ? 'Settle the rows marked “You choose” first' : applying === 0 ? 'Nothing to commit' : `Commit ${applying} ${applying === 1 ? 'change' : 'changes'}`}
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => act(async () => undefined)}>
              Check again
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => act(() => api(`/config-sets/${id}`, { method: 'DELETE' }).then(() => navigate('/config-sets')))}>
              Delete without committing
            </button>
          </div>
        </>
      )}

      {set.state === 'committed' && (
        <>
          <p>
            Committed {set.committedAt && formatDate(set.committedAt)}: {set.committedRows} {set.committedRows === 1 ? 'record' : 'records'} changed. Backing out puts each one back as it was before, unless it was changed here since.
          </p>
          <div className="actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => act(() => api(`/config-sets/${id}/back-out`, { method: 'POST' }), 'Backed out.')}>
              Back out
            </button>
          </div>
        </>
      )}
    </section>
  )
}

/** The set, and what its page needs with it: other sets to move entries to, or the preview. */
async function fetchSet(id: string) {
  const set = await api<FullSet>(`/config-sets/${id}`)
  let current: string | null = null
  let others: SetSummary[] = []
  if (!set.sourceName) {
    const list = await api<{ sets: SetSummary[]; current: string }>('/config-sets')
    current = list.current
    others = list.sets.filter((s) => !s.sourceName && s.state === 'in_progress' && s.id !== set.id)
  }
  const preview = set.state === 'retrieved' ? await api<{ rows: Row[]; ready: boolean }>(`/config-sets/${id}/preview`) : null
  return { set, current, others, preview }
}
