import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { api, ApiError } from '../api'
import { Notice, RecordHeader } from '../Record'
import { FIELD_TYPE_LABEL, kindLabel, STATE_LABEL, stateName, useTables, type CustomFieldType, type CustomTable, type FieldStateRule, type TableField } from '../fields'
import { Loading } from '../RecordParts'

type Choice = '' | 'yes' | 'no'
const toChoice = (v: boolean | undefined): Choice => (v === undefined ? '' : v ? 'yes' : 'no')
const fromChoice = (c: Choice) => (c === '' ? undefined : c === 'yes')

/**
 * One field of a table (/tables/:table/fields/:key), or a new column (/tables/:table/fields/new):
 * whether it's available, mandatory or hidden, and what changes in each state.
 */
export default function FieldForm() {
  const { table = '', key } = useParams()
  const isNew = !key
  const navigate = useNavigate()
  const { tables, reload } = useTables()
  const info = tables[table as CustomTable]
  const field = info?.fields.find((f) => f.key === key)
  if (!Object.keys(tables).length) return <Loading />
  if (!info || (!isNew && !field)) return <Navigate to={info ? `/tables/${table}` : '/tables'} replace />
  return (
    <Editor
      key={key ?? 'new'}
      table={table as CustomTable}
      tableLabel={info.label}
      states={info.states}
      field={field}
      onSaved={(saved) => {
        reload()
        navigate(`/tables/${table}/fields/${saved.key}`, { replace: true, state: { saved: true } })
      }}
    />
  )
}

function Editor({
  table,
  tableLabel,
  states,
  field,
  onSaved,
}: {
  table: CustomTable
  tableLabel: string
  states: string[]
  field?: TableField
  onSaved: (f: TableField) => void
}) {
  const isNew = !field
  const [type, setType] = useState<CustomFieldType>(field?.type ?? 'text')
  const [active, setActive] = useState(field?.active ?? true)
  const [mandatory, setMandatory] = useState(field?.mandatory ?? false)
  const [hidden, setHidden] = useState(field?.hidden ?? false)
  const [rules, setRules] = useState<Record<string, FieldStateRule>>(field?.states ?? {})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const locked = !!field?.core || !!field?.fixed
  const builtIn = !!field?.builtIn

  const setRule = (state: string, which: keyof FieldStateRule, choice: Choice) =>
    setRules((r) => {
      const next = { ...r[state], [which]: fromChoice(choice) }
      if (next[which] === undefined) delete next[which]
      const { [state]: _old, ...rest } = r
      return Object.keys(next).length ? { ...rest, [state]: next } : rest
    })

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim()
    const options = text('options')
      .split('\n')
      .map((o) => o.trim())
      .filter(Boolean)
    const body = {
      ...(!builtIn && { label: text('label'), help: text('help') }),
      ...(isNew && { type }),
      ...(!builtIn && type === 'choice' && { options }),
      active,
      mandatory,
      hidden,
      states: rules,
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const saved = isNew
        ? await api<TableField>(`/tables/${table}/fields`, { body })
        : await api<TableField>(`/tables/${table}/fields/${field.key}`, { method: 'PATCH', body })
      setNotice('Saved.')
      onSaved(saved)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the field')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="narrow">
      <RecordHeader
        back={{ to: `/tables/${table}`, label: tableLabel }}
        title={isNew ? 'New column' : field.label}
        meta={
          field?.fixed
            ? `${kindLabel(field)}. FlowDesk keeps this field, so it has no settings. Lists of ${tableLabel.toLowerCase()} can show it as a column.`
            : locked
            ? 'Always shown and always filled: a record can’t exist without it.'
            : builtIn
              ? `A built-in field of ${tableLabel.toLowerCase()}.`
              : `A column added to ${tableLabel.toLowerCase()}. Its name in the API: ${field?.key ?? 'made from the label'}.`
        }
        related={[{ to: `/tables/${table}`, label: `All fields of ${tableLabel.toLowerCase()}` }]}
      />
      <form className="form" onSubmit={submit}>
        {!builtIn && (
          <>
            <label>
              Label
              <input name="label" required maxLength={80} defaultValue={field?.label ?? ''} placeholder="Asset tag" />
            </label>
            <label>
              Type
              <select value={type} onChange={(e) => setType(e.target.value as CustomFieldType)} disabled={!isNew}>
                {(Object.keys(FIELD_TYPE_LABEL) as CustomFieldType[]).map((t) => (
                  <option key={t} value={t}>
                    {FIELD_TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
              {!isNew && <span className="hint">A column keeps its type: its records already hold values of it.</span>}
            </label>
            {type === 'choice' && (
              <label>
                Options, one per line
                <textarea name="options" rows={4} required defaultValue={field?.options.join('\n') ?? ''} />
              </label>
            )}
            <label>
              Help text
              <input name="help" maxLength={300} defaultValue={field?.help ?? ''} placeholder="Shown under the field on forms" />
            </label>
          </>
        )}

        {!field?.fixed && <fieldset className="plain" disabled={locked}>
          <legend>Everywhere</legend>
          <label className="check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Available
            <span className="hint">Off: gone from forms and lists, and never asked for. Values already saved are kept.</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={mandatory} disabled={!active} onChange={(e) => setMandatory(e.target.checked)} /> Mandatory
            <span className="hint">A record can’t be saved without it.</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={hidden} disabled={!active} onChange={(e) => setHidden(e.target.checked)} /> Hidden
            <span className="hint">Left off forms. A mandatory field always shows.</span>
          </label>
        </fieldset>}

        {states.length > 0 && !locked && (
          <fieldset className="plain" disabled={!active}>
            <legend>By state</legend>
            <p className="muted small">Leave a state as it is to follow the settings above. A rule for a state applies when a record moves into it, and while it stays there.</p>
            <table className="tickets state-rules">
              <thead>
                <tr>
                  <th scope="col">State</th>
                  <th scope="col">Mandatory</th>
                  <th scope="col">Hidden</th>
                </tr>
              </thead>
              <tbody>
                {states.map((s) => (
                  <tr key={s}>
                    <th scope="row">{STATE_LABEL[s] ?? s}</th>
                    {(['mandatory', 'hidden'] as const).map((which) => (
                      <td key={which}>
                        <select
                          aria-label={`${which === 'mandatory' ? 'Mandatory' : 'Hidden'} when ${stateName(s)}`}
                          value={toChoice(rules[s]?.[which])}
                          onChange={(e) => setRule(s, which, e.target.value as Choice)}
                        >
                          <option value="">As above</option>
                          <option value="yes">Yes</option>
                          <option value="no">No</option>
                        </select>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </fieldset>
        )}

        <Notice error={error} notice={notice} />
        {!locked && (
          <div className="actions">
            <Link className="button secondary" to={`/tables/${table}`}>
              Cancel
            </Link>
            <button type="submit" disabled={busy}>
              {busy ? 'Saving…' : isNew ? 'Add column' : 'Save changes'}
            </button>
          </div>
        )}
      </form>
    </section>
  )
}
