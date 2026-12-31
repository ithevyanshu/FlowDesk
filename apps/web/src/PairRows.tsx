import { Plus, X } from 'lucide-react'
import type { NameValue } from './restRequests'

/** Names with values, a row each: query values and headers. */
export function PairRows({ legend, hint, rows, addLabel, onChange }: { legend: string; hint?: string; rows: NameValue[]; addLabel: string; onChange: (rows: NameValue[]) => void }) {
  const set = (i: number, change: Partial<NameValue>) => onChange(rows.map((r, at) => (at === i ? { ...r, ...change } : r)))
  return (
    <fieldset className="pair-rows">
      <legend>{legend}</legend>
      {hint && <p className="hint">{hint}</p>}
      {rows.map((r, i) => (
        <div key={i} className="pair-row">
          <input aria-label={`${legend}: name ${i + 1}`} placeholder="Name" required maxLength={200} value={r.name} onChange={(e) => set(i, { name: e.target.value })} autoComplete="off" />
          <input aria-label={`${legend}: value ${i + 1}`} placeholder="Value" maxLength={4000} value={r.value} onChange={(e) => set(i, { value: e.target.value })} autoComplete="off" />
          <button type="button" className="secondary icon" aria-label={`Remove ${r.name || `row ${i + 1}`}`} onClick={() => onChange(rows.filter((_, at) => at !== i))}>
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="secondary small" onClick={() => onChange([...rows, { name: '', value: '' }])}>
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          {addLabel}
        </button>
      </div>
    </fieldset>
  )
}
