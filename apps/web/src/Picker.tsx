import { X } from 'lucide-react'

/** People or groups chosen one at a time from a list. */
export function Picker({ label, add, chosen, choices, onChange }: { label: string; add: string; chosen: { id: string; label: string }[]; choices: { id: string; label: string }[]; onChange: (ids: string[]) => void }) {
  const ids = chosen.map((c) => c.id)
  return (
    <>
      <label>
        {label}
        <select value="" onChange={(e) => e.target.value && onChange([...ids, e.target.value])}>
          <option value="">{add}</option>
          {choices
            .filter((c) => !ids.includes(c.id))
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
        </select>
      </label>
      {chosen.length > 0 && (
        <div className="rule-picks">
          {chosen.map((c) => (
            <span key={c.id} className="filter-chip">
              {c.label}
              <button type="button" className="icon" aria-label={`Remove ${c.label}`} onClick={() => onChange(ids.filter((x) => x !== c.id))}>
                <X size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  )
}
