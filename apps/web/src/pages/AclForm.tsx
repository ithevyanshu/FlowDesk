import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import {
  api,
  ApiError,
  ACCESS_TABLE_LABEL,
  ACL_OPERATIONS,
  CONDITION_LABEL,
  OPERATION_LABEL,
  ROLE_LABEL,
  ROLE_NOTE,
  ROLES,
  type AclCondition,
  type AclOperation,
  type AclRule,
  type AclRuleList,
  type AccessTable,
  type Role,
} from '../api'
import { Notice, RecordHeader } from '../Record'
import { fieldLabel } from '../acl'
import { ErrorLine, Loading } from '../RecordParts'

interface Draft {
  table: AccessTable
  operation: AclOperation
  field: string
  roles: Role[]
  condition: AclCondition
  description: string
  active: boolean
}

const BLANK: Draft = { table: 'incidents', operation: 'read', field: '', roles: [], condition: 'all', description: '', active: true }

/** One access control rule: which table, operation and field, for which roles, on which records. */
export default function AclForm() {
  const { id } = useParams()
  const isNew = !id
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [list, setList] = useState<AclRuleList | null>(null)
  const [rule, setRule] = useState<AclRule | null>(null)
  const [draft, setDraft] = useState<Draft>(() => ({ ...BLANK, table: (params.get('table') as AccessTable | null) ?? BLANK.table }))
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<AclRuleList>('/acl-rules')
      .then((l) => {
        setList(l)
        if (!id) return
        const found = l.rules.find((r) => r.id === id)
        if (!found) return setError('No such rule.')
        setRule(found)
        // Only what the form changes: the API refuses the rest.
        const { table, operation, field, roles, condition, description, active } = found
        setDraft({ table, operation, field: field ?? '', roles, condition, description, active })
      })
      .catch(() => setError('Could not load the rule'))
  }, [id])

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const fields = (list?.fields[draft.table] ?? []).filter((f) => f.operations.includes(draft.operation))
  // Conditions are about whose ticket or deal it is, so they need one: not for other tables or creating.
  const conditions = list?.conditions[draft.table] ?? (['all'] as AclCondition[])
  const conditional = conditions.length > 1 && draft.operation !== 'create'
  const locked = !!rule?.locked

  async function submit(event: FormEvent) {
    event.preventDefault()
    const body = { ...draft, field: draft.field || null, condition: conditional ? draft.condition : 'all' }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (isNew) {
        const created = await api<AclRule>('/acl-rules', { body })
        navigate(`/acl/${created.id}`, { replace: true })
      } else {
        setRule(await api<AclRule>(`/acl-rules/${id}`, { method: 'PATCH', body }))
        setNotice('Saved. It applies from the next click.')
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the rule')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!window.confirm('Delete this rule? People it let in lose that access at their next click.')) return
    try {
      await api(`/acl-rules/${id}`, { method: 'DELETE' })
      navigate(`/acl?table=${draft.table}`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not delete the rule')
    }
  }

  if (!list || (!isNew && !rule)) {
    return (
      <section className="narrow">
        <RecordHeader back={{ to: '/acl', label: 'Access control' }} title="Access rule" />
        {error ? <ErrorLine>{error}</ErrorLine> : <Loading />}
      </section>
    )
  }

  const title = isNew
    ? 'New access rule'
    : `${ACCESS_TABLE_LABEL[rule!.table]}: ${OPERATION_LABEL[rule!.operation].toLowerCase()}`

  return (
    <section className="narrow">
      <RecordHeader
        back={{ to: '/acl', label: 'Access control' }}
        title={title}
        meta={[rule?.field && `Field: ${fieldLabel(list, rule)}`, locked && 'Built in: it keeps admins in and the ticket forms working, so it can’t be changed.']
          .filter(Boolean)
          .join('. ') || undefined}
        actions={
          !isNew &&
          !locked && (
            <button type="button" className="secondary" onClick={remove}>
              Delete rule
            </button>
          )
        }
        related={[{ to: `/acl?table=${draft.table}`, label: `Every rule for ${ACCESS_TABLE_LABEL[draft.table].toLowerCase()}` }]}
      />
      <form className="form" onSubmit={submit}>
        <fieldset disabled={locked} className="plain">
          <div className="form-row">
            <label>
              Table
              <select
                value={draft.table}
                onChange={(e) => setDraft((d) => ({ ...d, table: e.target.value as AccessTable, field: '', condition: 'all' }))}
              >
                {list.tables.map((t) => (
                  <option key={t} value={t}>
                    {ACCESS_TABLE_LABEL[t]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Operation
              <select value={draft.operation} onChange={(e) => setDraft((d) => ({ ...d, operation: e.target.value as AclOperation, field: '' }))}>
                {ACL_OPERATIONS.map((o) => (
                  <option key={o} value={o}>
                    {OPERATION_LABEL[o]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Field
            <select value={draft.field} onChange={(e) => set('field', e.target.value)} disabled={!fields.length}>
              <option value="">The whole record</option>
              {fields.map((f) => (
                <option key={f.field} value={f.field}>
                  {f.label}
                </option>
              ))}
            </select>
            <span className="hint">
              {draft.field && list.closed[draft.table]?.includes(draft.field)
                ? 'With no active rule, only admins may use this field. Its rules decide who else may. They still need the record rule too.'
                : draft.field
                  ? 'Once a field has a rule, only the people its rules let in may use it. They still need the record rule too.'
                : fields.length
                  ? 'Or pick one field to narrow who may use it.'
                  : 'This table has no fields to narrow for this operation.'}
            </span>
          </label>
          <fieldset>
            <legend>Roles</legend>
            <div className="check-grid">
              {ROLES.map((r) => (
                <label key={r} className="check">
                  <input
                    type="checkbox"
                    checked={draft.roles.includes(r)}
                    onChange={(e) => set('roles', e.target.checked ? [...draft.roles, r] : draft.roles.filter((x) => x !== r))}
                  />
                  <span>
                    {ROLE_LABEL[r]}
                    <span className="hint">{ROLE_NOTE[r]}</span>
                  </span>
                </label>
              ))}
            </div>
            <span className="hint">{draft.roles.length ? 'Anyone with one of these roles.' : 'No roles ticked: everyone who is signed in.'}</span>
          </fieldset>
          <label>
            Which records
            <select value={conditional ? draft.condition : 'all'} onChange={(e) => set('condition', e.target.value as AclCondition)} disabled={!conditional}>
              {conditions.map((c) => (
                <option key={c} value={c}>
                  {CONDITION_LABEL[c]}
                </option>
              ))}
            </select>
            {!conditional && <span className="hint">Only reading and changing incidents, requests and deals can depend on whose they are.</span>}
          </label>
          <label>
            Description
            <textarea rows={2} maxLength={500} value={draft.description} onChange={(e) => set('description', e.target.value)} placeholder="Why the rule exists" />
          </label>
          <label className="check">
            <input type="checkbox" checked={draft.active} onChange={(e) => set('active', e.target.checked)} />
            Active
          </label>
        </fieldset>
        <Notice error={error} notice={notice} />
        {!locked && (
          <div className="actions">
            <button type="submit" disabled={busy}>
              {isNew ? 'Create rule' : 'Save changes'}
            </button>
          </div>
        )}
      </form>
    </section>
  )
}
