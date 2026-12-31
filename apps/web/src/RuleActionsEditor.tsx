import { Plus, X } from 'lucide-react'
import { isStaffRoles, joinsGroups, PRIORITY_LABEL, STATUS_LABEL, type Group, type Priority, type TicketStatus, type User } from './api'
import { ASSET_STATUS_LABEL } from './assets'
import type { TableField } from './fields'
import type { RuleActions, RuleOptions } from './notificationRules'

const blankValue = (f: TableField): string | number | boolean => (f.type === 'checkbox' ? true : f.type === 'number' ? 0 : f.type === 'choice' ? (f.options[0] ?? '') : '')

/** What a rule does to the record: only what its table can take is offered. */
export function RuleActionsEditor({
  about,
  actions: a,
  fields,
  people,
  groups,
  onChange,
}: {
  about: RuleOptions['tables'][number]
  actions: RuleActions
  /** The table's added fields. */
  fields: TableField[]
  people: (User & { active: boolean })[]
  groups: Group[]
  onChange: (change: Partial<RuleActions>) => void
}) {
  // Only who these records can be given to: with a group chosen, someone in it.
  const chosenGroup = about.key === 'assets' ? undefined : groups.find((g) => g.id === a.groupId)
  const takes = (p: User) => {
    const inGroup = chosenGroup?.members.find((m) => m.id === p.id)
    if (chosenGroup && !inGroup) return false
    if (['incidents', 'requests', 'subtasks'].includes(about.key)) return isStaffRoles(p.roles)
    if (about.key === 'problems' || about.key === 'changes') return inGroup?.works?.[about.key] ?? joinsGroups(p.roles)
    return !p.roles.includes('customer')
  }
  const does = (act: RuleOptions['tables'][number]['acts'][number]) => about.acts.includes(act)
  const owned = ['assets', 'companies', 'deals'].includes(about.key)
  const free = fields.filter((f) => !a.fields.some((x) => x.key === f.key))
  const setField = (key: string, value: string | number | boolean) => onChange({ fields: a.fields.map((f) => (f.key === key ? { key, value } : f)) })
  const groupChoices = (
    <>
      {a.groupId && !groups.some((g) => g.id === a.groupId) && <option value={a.groupId}>A deleted group</option>}
      {groups.map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
    </>
  )
  return (
    <>
      {does('group') && (
        <label>
          {about.key === 'assets' ? 'Support group' : 'Assign to group'}
          <select value={a.groupId ?? ''} onChange={(e) => onChange({ groupId: e.target.value || null })}>
            <option value="">Leave as it is</option>
            {groupChoices}
          </select>
        </label>
      )}
      {does('assignee') && (
        <label>
          {about.key === 'assets' ? 'Give to' : owned ? 'Owner' : 'Assign to person'}
          <select value={a.assigneeId ?? ''} onChange={(e) => onChange({ assigneeId: e.target.value || null })}>
            <option value="">Leave as it is</option>
            {people
              .filter((p) => (p.active && takes(p)) || p.id === a.assigneeId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {!p.active ? ' (inactive)' : takes(p) ? '' : ' (can’t be given these)'}
                </option>
              ))}
          </select>
        </label>
      )}
      {does('priority') && (
        <label>
          Priority
          <select value={a.priority ?? ''} onChange={(e) => onChange({ priority: (e.target.value || null) as Priority | null })}>
            <option value="">Leave as it is</option>
            {Object.entries(PRIORITY_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      {does('status') && (
        <label>
          Status
          <select value={a.status ?? ''} onChange={(e) => onChange({ status: e.target.value || null, ...(!e.target.value && { statusNote: '' }) })}>
            <option value="">Leave as it is</option>
            {about.statuses.map((s) => (
              <option key={s} value={s}>
                {about.key === 'assets' ? ASSET_STATUS_LABEL[s as keyof typeof ASSET_STATUS_LABEL] : STATUS_LABEL[s as TicketStatus]}
              </option>
            ))}
          </select>
          {about.key !== 'assets' && <span className="hint">Only from In progress, as when a person does it.</span>}
        </label>
      )}
      {a.status && about.key !== 'assets' && (
        <label>
          {a.status === 'resolved' ? 'Resolution, sent to the requester' : 'Why it’s on hold'}
          <textarea required rows={2} maxLength={2000} value={a.statusNote} onChange={(e) => onChange({ statusNote: e.target.value })} />
        </label>
      )}
      {a.fields.map(({ key, value }) => {
        const f = fields.find((x) => x.key === key)
        return (
          <div key={key} className="rule-field">
            <label>
              {f?.label ?? `${key} (this field has gone)`}
              {!f ? null : f.type === 'choice' ? (
                <select value={String(value)} onChange={(e) => setField(key, e.target.value)}>
                  {f.options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : f.type === 'checkbox' ? (
                <select value={String(value)} onChange={(e) => setField(key, e.target.value === 'true')}>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              ) : (
                <input
                  required
                  type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                  step={f.type === 'number' ? 'any' : undefined}
                  maxLength={f.type === 'number' || f.type === 'date' ? undefined : 1000}
                  value={String(value)}
                  onChange={(e) => setField(key, f.type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value)}
                />
              )}
            </label>
            <button type="button" className="icon" aria-label={`Don’t set ${f?.label ?? key}`} onClick={() => onChange({ fields: a.fields.filter((x) => x.key !== key) })}>
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        )
      })}
      {free.length > 0 && (
        <label>
          Your own fields
          <select
            value=""
            onChange={(e) => {
              const f = free.find((x) => x.key === e.target.value)
              if (f) onChange({ fields: [...a.fields, { key: f.key, value: blankValue(f) }] })
            }}
          >
            <option value="">Set a field</option>
            {free.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {does('note') && (
        <label>
          Add a work note
          <textarea rows={2} maxLength={2000} value={a.note} onChange={(e) => onChange({ note: e.target.value })} />
          <span className="hint">Seen by the desk only.</span>
        </label>
      )}
      {does('subtask') &&
        (a.subtask ? (
          <div className="rule-field">
            <div className="rule-subtask">
              <label>
                Subtask
                <input required minLength={3} maxLength={200} value={a.subtask.title} onChange={(e) => onChange({ subtask: { ...a.subtask!, title: e.target.value } })} />
              </label>
              <label>
                For group
                <select required value={a.subtask.groupId} onChange={(e) => onChange({ subtask: { ...a.subtask!, groupId: e.target.value } })}>
                  <option value="">Choose…</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button type="button" className="icon" aria-label="Don’t add a subtask" onClick={() => onChange({ subtask: null })}>
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div>
            <button type="button" className="secondary small" onClick={() => onChange({ subtask: { title: '', groupId: '' } })}>
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              Add a subtask
            </button>
          </div>
        ))}
    </>
  )
}
