import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api } from '../api'
import type { AssetClass } from '../assets'
import { fromDraftFields, QuestionsEditor, toDraftFields, type DraftField } from '../QuestionsEditor'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'

/** Admin: the kinds of asset, and what each records besides the usual fields. */
export default function AssetClasses() {
  const [classes, setClasses] = useState<AssetClass[] | null>(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<AssetClass | 'new' | null>(null)
  const load = useCallback(
    () =>
      api<AssetClass[]>('/asset-classes')
        .then(setClasses)
        .catch(() => setError('Could not load the classes')),
    [],
  )
  useEffect(() => void load(), [load])
  return (
    <section className="narrow-wide">
      <RecordHeader
        title="Asset classes"
        meta="Kinds of asset, and the details each one records."
        related={[
          { to: '/assets', label: 'Assets' },
          { to: '/tables/assets', label: 'Fields on every asset' },
        ]}
        actions={
          !editing && (
            <button type="button" onClick={() => setEditing('new')}>
              New class
            </button>
          )
        }
      />
      <ErrorLine>{error}</ErrorLine>
      {!classes && !error && <Loading />}
      {editing ? (
        <ClassForm key={editing === 'new' ? 'new' : editing.id} value={editing === 'new' ? null : editing} onDone={() => (setEditing(null), void load())} onCancel={() => setEditing(null)} />
      ) : (
        <ul className="setup-list">
          {classes?.map((c) => (
            <li key={c.id}>
              <div>
                <strong>{c.name}</strong>
                <p className="muted small">
                  {c.count === 1 ? '1 asset' : `${c.count} assets`}
                  {c.fields.length ? `. Records ${c.fields.map((f) => f.label.toLowerCase()).join(', ')}` : ''}
                  {c.active ? '' : '. No longer offered'}
                </p>
              </div>
              <button type="button" className="link" onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}>
                Edit
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ClassForm({ value, onDone, onCancel }: { value: AssetClass | null; onDone: () => void; onCancel: () => void }) {
  const [fields, setFields] = useState<DraftField[]>(toDraftFields(value?.fields ?? []))
  const { busy, error, run } = useRun(onDone)
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body = { name: String(form.get('name')).trim(), fields: fromDraftFields(fields), active: form.get('active') === 'on' }
    void run(() => api(`/asset-classes${value ? `/${value.id}` : ''}`, { method: value ? 'PUT' : 'POST', body }))
  }
  return (
    <form className="form" onSubmit={save}>
      <label>
        Name
        <input name="name" required minLength={2} maxLength={80} defaultValue={value?.name} placeholder="Printer" autoFocus />
      </label>
      <fieldset>
        <legend>Details</legend>
        <QuestionsEditor
          fields={fields}
          onChange={setFields}
          empty="None: assets of this class only have the usual fields."
          words={{ one: 'Detail', type: 'Type', add: 'Add a detail', remove: 'Remove' }}
        />
        {value && value.count > 0 && <p className="hint">A detail you remove disappears from this class’s assets. Its values go the next time each one is saved.</p>}
      </fieldset>
      <label className="check">
        <input type="checkbox" name="active" defaultChecked={value?.active ?? true} /> Offered for new assets
      </label>
      <Notice error={error} />
      <div className="actions">
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save class'}
        </button>
      </div>
    </form>
  )
}
