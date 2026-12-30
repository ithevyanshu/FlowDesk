import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import {
  describeCondition,
  groupConditions,
  NO_VALUE,
  OPERATOR_LABEL,
  OPERATORS_FOR,
  TIME_SPAN,
  type Condition,
  type FilterField,
  type FilterOperator,
} from './conditions'

export const blank = (field: FilterField, or = false): Condition => ({
  field: field.key,
  op: OPERATORS_FOR[field.kind][0],
  value: field.kind === 'boolean' ? 'true' : field.kind === 'choice' ? (field.choices?.[0]?.value ?? '') : '',
  or,
})

/** Whether a condition has what it needs to run. */
export const complete = (c: Condition) => NO_VALUE.includes(c.op) || c.value.trim() !== ''

/**
 * Builds a list's condition filter: rows of field, operator and value, each joined to the one
 * before by "and" or "or". Run applies it; nothing changes until then.
 */
export function FilterBuilder({
  fields,
  conditions,
  onApply,
  onCancel,
}: {
  fields: FilterField[]
  conditions: Condition[]
  onApply: (conditions: Condition[]) => void
  onCancel: () => void
}) {
  const [rows, setRows] = useState<Condition[]>(() => (conditions.length ? conditions : fields.length ? [blank(fields[0])] : []))
  const ready = rows.length > 0 && rows.every(complete)

  return (
    <form
      className="filter-builder"
      aria-label="Filter conditions"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) onApply(rows)
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <ConditionRows fields={fields} rows={rows} onChange={setRows} focusLast />
      {rows.length === 0 && <p className="muted small">No conditions: the list shows everything.</p>}
      <div className="filter-actions">
        <button type="button" className="secondary small" onClick={() => setRows((r) => [...r, blank(fields[0])])} disabled={rows.length >= 30}>
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          Add condition
        </button>
        <span className="filter-actions-end">
          <button type="button" className="link" onClick={() => onApply([])}>
            Clear all
          </button>
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" disabled={rows.length > 0 && !ready}>
            Run filter
          </button>
        </span>
      </div>
    </form>
  )
}

/** The rows of a filter: field, operator and value, each joined to the one before. */
export function ConditionRows({ fields, rows, onChange, focusLast = false }: { fields: FilterField[]; rows: Condition[]; onChange: (rows: Condition[]) => void; focusLast?: boolean }) {
  const fieldOf = (key: string) => fields.find((f) => f.key === key) ?? fields[0]
  const set = (i: number, change: Partial<Condition>) => onChange(rows.map((row, j) => (j === i ? { ...row, ...change } : row)))
  const setOp = (i: number, op: FilterOperator) => {
    const row = rows[i]
    const field = fieldOf(row.field)
    let value = row.value
    if (NO_VALUE.includes(op)) value = ''
    else if (TIME_SPAN[op] !== TIME_SPAN[row.op]) value = ''
    else if (field.kind === 'choice' && (op === '=' || op === '!=')) value = value.split(',')[0] || (field.choices?.[0]?.value ?? '')
    else if (NO_VALUE.includes(row.op) && field.kind === 'choice') value = field.choices?.[0]?.value ?? ''
    set(i, { op, value })
  }
  return (
    <ol className="filter-rows">
      {rows.map((row, i) => {
        const field = fieldOf(row.field)
        const n = i + 1
        return (
          <li key={i} className="filter-row">
            {i === 0 ? (
              <span className="filter-join">Where</span>
            ) : (
              <select className="filter-join" aria-label={`Condition ${n}: join with`} value={row.or ? 'or' : 'and'} onChange={(e) => set(i, { or: e.target.value === 'or' })}>
                <option value="and">and</option>
                <option value="or">or</option>
              </select>
            )}
            <select aria-label={`Condition ${n}: field`} value={row.field} autoFocus={focusLast && i === rows.length - 1} onChange={(e) => set(i, blank(fieldOf(e.target.value), row.or))}>
              {fields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
            <select aria-label={`Condition ${n}: operator`} value={row.op} onChange={(e) => setOp(i, e.target.value as FilterOperator)}>
              {OPERATORS_FOR[field.kind].map((op) => (
                <option key={op} value={op}>
                  {OPERATOR_LABEL[op]}
                </option>
              ))}
            </select>
            <ValueInput field={field} condition={row} label={`Condition ${n}: value`} onChange={(value) => set(i, { value })} />
            <button type="button" className="secondary icon" aria-label={`Remove condition ${n}`} onClick={() => onChange(rows.filter((_, j) => j !== i).map((c, j) => (j === 0 ? { ...c, or: false } : c)))}>
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </li>
        )
      })}
    </ol>
  )
}

/** The value box a condition needs: none, a list, a date, a length of time, or text. */
function ValueInput({ field, condition: c, label, onChange }: { field: FilterField; condition: Condition; label: string; onChange: (value: string) => void }) {
  if (NO_VALUE.includes(c.op)) return <span className="filter-value" />
  if (field.kind === 'boolean')
    return (
      <select className="filter-value" aria-label={label} value={c.value} onChange={(e) => onChange(e.target.value)}>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    )
  if (field.kind === 'choice' && (c.op === 'IN' || c.op === 'NOTIN')) {
    const picked = new Set(c.value.split(',').filter(Boolean))
    return (
      <fieldset className="filter-value filter-choices">
        <legend className="sr-only">{label}</legend>
        {field.choices?.map((choice) => (
          <label key={choice.value}>
            <input
              type="checkbox"
              checked={picked.has(choice.value)}
              onChange={(e) => {
                const next = new Set(picked)
                if (e.target.checked) next.add(choice.value)
                else next.delete(choice.value)
                // Kept in the list's own order, so the same choice reads the same way.
                onChange((field.choices ?? []).filter((x) => next.has(x.value)).map((x) => x.value).join(','))
              }}
            />
            {choice.label}
          </label>
        ))}
      </fieldset>
    )
  }
  if (field.kind === 'choice')
    return (
      <select className="filter-value" aria-label={label} value={c.value} onChange={(e) => onChange(e.target.value)}>
        {field.choices?.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    )
  if (TIME_SPAN[c.op])
    return (
      <span className="filter-value filter-days">
        <input type="number" min={1} max={9999} aria-label={label} value={c.value} onChange={(e) => onChange(e.target.value)} />
        {TIME_SPAN[c.op]}s
      </span>
    )
  if (field.kind === 'date' || field.kind === 'day')
    return <input className="filter-value" type="date" aria-label={label} value={c.value} onChange={(e) => onChange(e.target.value)} />
  if (field.kind === 'number')
    return <input className="filter-value" type="number" step="any" aria-label={label} value={c.value} onChange={(e) => onChange(e.target.value)} />
  return <input className="filter-value" type="text" maxLength={200} aria-label={label} value={c.value} onChange={(e) => onChange(e.target.value.replace(/\^/g, ''))} />
}

/**
 * The filter as a breadcrumb: each part is one condition or several joined by "or", and the
 * parts are joined by "and". A part can be removed on its own.
 */
export function FilterCrumbs({ fields, conditions, onChange, onEdit }: { fields: FilterField[]; conditions: Condition[]; onChange: (conditions: Condition[]) => void; onEdit: () => void }) {
  const groups = groupConditions(conditions)
  const without = (g: number) =>
    groups
      .filter((_, j) => j !== g)
      .flatMap((group) => group.map((c, k) => ({ ...c, or: k > 0 })))
  return (
    <div className="filter-crumbs" role="group" aria-label="Filter">
      <button type="button" className="link" onClick={onEdit}>
        Filtered
      </button>
      {groups.map((group, g) => (
        <span key={g} className="filter-crumb">
          {g > 0 && <span className="muted">and</span>}
          <span className="filter-chip">
            {group.map((c) => describeCondition(c, fields)).join(' or ')}
            <button type="button" className="icon" aria-label={`Remove ${group.map((c) => describeCondition(c, fields)).join(' or ')}`} onClick={() => onChange(without(g))}>
              <X size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </span>
        </span>
      ))}
      <button type="button" className="link" onClick={() => onChange([])}>
        Clear filter
      </button>
    </div>
  )
}
