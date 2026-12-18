import { useState } from 'react'
import { LEVEL_LABEL, toLocalInput, type ChangeLevel } from './changes'

/** Risk and impact, side by side. */
export function LevelInputs({ risk = 'low', impact = 'low' }: { risk?: ChangeLevel; impact?: ChangeLevel }) {
  const select = (name: string, label: string, value: ChangeLevel) => (
    <label>
      {label}
      <select name={name} defaultValue={value}>
        {Object.entries(LEVEL_LABEL).map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <>
      {select('risk', 'Risk', risk)}
      {select('impact', 'Impact', impact)}
    </>
  )
}

/** When it's done: the end can't be before the start. */
export function WindowInputs({
  start,
  end,
  names = ['plannedStart', 'plannedEnd'],
  labels = ['Planned start', 'Planned end'],
  required,
}: {
  start?: string | null
  end?: string | null
  names?: [string, string]
  labels?: [string, string]
  required?: boolean
}) {
  const [from, setFrom] = useState(toLocalInput(start))
  return (
    <>
      <label>
        {labels[0]}
        <input type="datetime-local" name={names[0]} value={from} onChange={(e) => setFrom(e.target.value)} required={required} />
      </label>
      <label>
        {labels[1]}
        <input type="datetime-local" name={names[1]} defaultValue={toLocalInput(end)} min={from || undefined} required={required} />
      </label>
    </>
  )
}

/** Affected services, separated by commas. Names in use are offered, so people spell them alike. */
export function ServicesInput({ value = [], known, required }: { value?: string[]; known: string[]; required?: boolean }) {
  const [text, setText] = useState(value.join(', '))
  const named = text.split(',').map((s) => s.trim().toLowerCase())
  const left = known.filter((s) => !named.includes(s.toLowerCase())).slice(0, 12)
  return (
    <div className="services-input">
      <label>
        Affected services
        <input name="services" value={text} onChange={(e) => setText(e.target.value)} placeholder="Email, VPN" maxLength={2000} required={required} />
      </label>
      {left.length > 0 && (
        <p className="services-known">
          <span className="muted">Used before:</span>
          {left.map((s) => (
            <button key={s} type="button" className="link" onClick={() => setText(text.trim() ? `${text.trim().replace(/,$/, '')}, ${s}` : s)}>
              {s}
            </button>
          ))}
        </p>
      )}
    </div>
  )
}

const PLANS = [
  { name: 'implementationPlan', field: 'implementation_plan', label: 'Implementation plan', hint: 'The steps, and who does them' },
  { name: 'backoutPlan', field: 'backout_plan', label: 'Backout plan', hint: 'How to undo it if it goes wrong' },
  { name: 'testPlan', field: 'test_plan', label: 'Test plan', hint: 'How you’ll know it worked' },
] as const

export function PlanInputs({
  values = {},
  show = () => true,
  required = () => false,
  rows = 3,
}: {
  values?: Partial<Record<'implementationPlan' | 'backoutPlan' | 'testPlan', string>>
  show?: (key: string) => boolean
  required?: (key: string) => boolean
  rows?: number
}) {
  return PLANS.filter((p) => show(p.field)).map((p) => (
    <label key={p.name}>
      {p.label}
      <textarea name={p.name} rows={rows} maxLength={20000} defaultValue={values[p.name]} placeholder={p.hint} required={required(p.field)} />
    </label>
  ))
}
