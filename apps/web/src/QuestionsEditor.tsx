import type { CatalogField } from './api'

/** A field being edited: choices as typed text, and whether its key still follows its label. */
export type DraftField = CatalogField & { optionsText?: string; isNew?: boolean }

const FIELD_TYPES: { value: CatalogField['type']; label: string }[] = [
  { value: 'text', label: 'Short text' },
  { value: 'textarea', label: 'Long text' },
  { value: 'number', label: 'Number' },
  { value: 'select', label: 'List' },
  { value: 'date', label: 'Date' },
  { value: 'checkbox', label: 'Yes / no' },
]

/** A field key from its label: "Cost centre" -> "cost_centre". */
const keyFrom = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'f_$1')
    .slice(0, 40) || 'field'

export const toDraftFields = (fields: CatalogField[]): DraftField[] => fields.map((f) => ({ ...f, optionsText: f.options?.join(', ') }))

export const fromDraftFields = (fields: DraftField[]): CatalogField[] =>
  fields.map(({ optionsText, isNew: _n, ...f }) => ({
    ...f,
    options:
      f.type === 'select'
        ? (optionsText ?? '')
            .split(',')
            .map((o) => o.trim())
            .filter(Boolean)
        : undefined,
  }))

/** Edits a list of fields someone fills in: a catalog item's questions, or an asset class's details. */
export function QuestionsEditor({
  fields,
  onChange,
  empty,
  words = { one: 'Question', type: 'Answer type', add: 'Add a question', remove: 'Remove question' },
}: {
  fields: DraftField[]
  onChange: (fields: DraftField[]) => void
  empty: string
  words?: { one: string; type: string; add: string; remove: string }
}) {
  const setField = (i: number, changes: Partial<DraftField>) => onChange(fields.map((f, j) => (j === i ? { ...f, ...changes } : f)))
  return (
    <>
      {fields.length === 0 && <p className="hint">{empty}</p>}
      {fields.map((f, i) => (
        <div key={i} className="field-edit">
          <label>
            {words.one}
            <input required maxLength={100} value={f.label} onChange={(e) => setField(i, { label: e.target.value, ...(f.isNew && { key: keyFrom(e.target.value) }) })} />
          </label>
          <label>
            {words.type}
            <select value={f.type} onChange={(e) => setField(i, { type: e.target.value as CatalogField['type'] })}>
              {FIELD_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          {f.type === 'select' && (
            <label>
              Choices, separated by commas
              <input required value={f.optionsText ?? ''} onChange={(e) => setField(i, { optionsText: e.target.value })} />
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={!!f.required} onChange={(e) => setField(i, { required: e.target.checked })} />
            Required
          </label>
          <button type="button" className="link" onClick={() => onChange(fields.filter((_, j) => j !== i))}>
            {words.remove}
          </button>
        </div>
      ))}
      {fields.length < 20 && (
        <button type="button" className="secondary" onClick={() => onChange([...fields, { key: 'field', label: '', type: 'text', isNew: true }])}>
          {words.add}
        </button>
      )}
    </>
  )
}
