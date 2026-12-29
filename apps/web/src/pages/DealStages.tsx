import { useEffect, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { api } from '../api'
import { STAGE_KIND_LABEL, type DealStageKind, type DealStageList } from '../deals'
import { Notice, RecordHeader } from '../Record'
import { useRun } from '../RecordParts'

type Row = DealStageList['stages'][number]

/** Admin: the stages every deal goes through, their order and the chance of winning in each. */
export default function DealStages() {
  const [setup, setSetup] = useState<DealStageList | null>(null)
  const [editing, setEditing] = useState<Row | 'new' | null>(null)
  const { busy, error, setError, run } = useRun(() => {}, 'Could not change the stages. Try again.')
  useEffect(() => {
    api<DealStageList>('/deal-stages')
      .then(setSetup)
      .catch(() => setError('Could not load the stages'))
  }, [setError])
  const stages = setup?.stages ?? []
  const swap = (i: number, by: -1 | 1) => {
    const ids = stages.map((s) => s.id)
    ;[ids[i], ids[i + by]] = [ids[i + by], ids[i]]
    void run(async () => setSetup(await api<DealStageList>('/deal-stages/order', { method: 'PUT', body: { ids } })))
  }
  const remove = (s: Row) => {
    if (window.confirm(`Delete the stage ${s.name}?`)) void run(async () => setSetup(await api<DealStageList>(`/deal-stages/${s.id}`, { method: 'DELETE' })))
  }
  return (
    <section className="change-setup">
      <RecordHeader
        title="Deal stages"
        meta="The steps a deal goes through, in the order the pipeline shows them. A new deal starts in the first open one."
        related={[
          { to: '/crm/pipeline', label: 'Pipeline' },
          { to: '/tables/deals', label: 'Fields on every deal' },
          { to: '/organisation', label: 'Currency' },
        ]}
        actions={
          !editing && (
            <button type="button" onClick={() => setEditing('new')}>
              New stage
            </button>
          )
        }
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {editing ? (
        <StageForm
          key={editing === 'new' ? 'new' : editing.id}
          value={editing === 'new' ? null : editing}
          onDone={(next) => {
            setSetup(next)
            setEditing(null)
            setError('')
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <ul className="setup-list">
          {stages.map((s, i) => (
            <li key={s.id}>
              <div>
                <strong>{s.name}</strong>
                <p className="muted small">
                  {s.kind === 'open' ? `${s.probability}% chance of winning` : `Deals here are ${s.kind}`}. {s.deals === 1 ? '1 deal' : `${s.deals ?? 0} deals`}
                </p>
              </div>
              <span className="stage-actions">
                <button type="button" className="secondary icon" disabled={busy || i === 0} onClick={() => swap(i, -1)} aria-label={`Move ${s.name} up`}>
                  <ArrowUp size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <button type="button" className="secondary icon" disabled={busy || i === stages.length - 1} onClick={() => swap(i, 1)} aria-label={`Move ${s.name} down`}>
                  <ArrowDown size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
                <button type="button" className="link" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}>
                  Edit
                </button>
                <button type="button" className="link" disabled={busy} onClick={() => remove(s)} aria-label={`Delete ${s.name}`}>
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function StageForm({ value, onDone, onCancel }: { value: Row | null; onDone: (next: DealStageList) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<DealStageKind>(value?.kind ?? 'open')
  const { busy, error, run } = useRun(() => {})
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body = { name: String(form.get('name')).trim(), probability: Number(form.get('probability') ?? 0), ...(!value && { kind }) }
    void run(async () => onDone(await api<DealStageList>(`/deal-stages${value ? `/${value.id}` : ''}`, { method: value ? 'PATCH' : 'POST', body })))
  }
  return (
    <form className="form" onSubmit={save}>
      <label>
        Name
        <input name="name" required minLength={2} maxLength={60} defaultValue={value?.name} placeholder="Demo" autoFocus />
      </label>
      {!value && (
        <label>
          Deals here are
          <select value={kind} onChange={(e) => setKind(e.target.value as DealStageKind)}>
            {Object.entries(STAGE_KIND_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <span className="hint">This can’t be changed later: how past deals ended depends on it.</span>
        </label>
      )}
      {kind === 'open' && (
        <label>
          Chance of winning (%)
          <input name="probability" type="number" min={0} max={100} step={1} required defaultValue={value?.probability ?? 50} />
        </label>
      )}
      <Notice error={error} />
      <div className="actions">
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save stage'}
        </button>
      </div>
    </form>
  )
}
