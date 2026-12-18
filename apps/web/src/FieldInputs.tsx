import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from './api'
import { FieldsContext, formatCustom, type TableField, type Tables } from './fields'

/** Loads every table's fields once, for the whole app; admins' changes reload it. */
export function FieldsProvider({ children }: { children: ReactNode }) {
  const [tables, setTables] = useState<Tables>({})
  const [version, setVersion] = useState(0)
  useEffect(() => {
    api<Tables>('/tables')
      .then(setTables)
      .catch(() => {})
  }, [version])
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const value = useMemo(() => ({ tables, reload }), [tables, reload])
  return <FieldsContext.Provider value={value}>{children}</FieldsContext.Provider>
}

/** Inputs for a table's added columns, named custom.<key> for readCustom. */
export function CustomInputs({
  fields,
  values = {},
  required,
  disabled,
  prefix = 'custom',
}: {
  fields: TableField[]
  values?: Record<string, unknown>
  /** Whether a field must be filled here: the form's state decides. */
  required: (key: string) => boolean
  disabled?: boolean
  /** What the inputs' names start with, when a form holds two sets. */
  prefix?: string
}) {
  return (
    <>
      {fields.map((f) => {
        const name = `${prefix}.${f.key}`
        const value = values[f.key]
        const must = required(f.key)
        const hint = f.help && <span className="hint">{f.help}</span>
        if (f.type === 'checkbox')
          return (
            <label key={f.key} className="check">
              <input type="checkbox" name={name} defaultChecked={value === true} disabled={disabled} /> {f.label}
              {hint}
            </label>
          )
        return (
          <label key={f.key}>
            {f.label}
            {f.type === 'textarea' ? (
              <textarea name={name} rows={3} maxLength={10000} defaultValue={typeof value === 'string' ? value : ''} required={must} disabled={disabled} />
            ) : f.type === 'choice' ? (
              <select name={name} defaultValue={typeof value === 'string' ? value : ''} required={must} disabled={disabled}>
                <option value="">{must ? 'Choose…' : 'None'}</option>
                {f.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : (
              <input
                name={name}
                type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                step={f.type === 'number' ? 'any' : undefined}
                maxLength={f.type === 'text' ? 1000 : undefined}
                defaultValue={value === undefined || value === null ? '' : String(value)}
                required={must}
                disabled={disabled}
              />
            )}
            {hint}
          </label>
        )
      })}
    </>
  )
}

/** Added columns as read-only facts, for people who can't edit the record. */
export function CustomFacts({ fields, values = {} }: { fields: TableField[]; values?: Record<string, unknown> }) {
  if (!fields.length) return null
  return (
    <dl className="facts">
      {fields.map((f) => (
        <div key={f.key}>
          <dt>{f.label}</dt>
          <dd>{formatCustom(f, values[f.key]) || <span className="muted">Not set</span>}</dd>
        </div>
      ))}
    </dl>
  )
}
