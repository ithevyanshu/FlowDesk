import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api, ApiError, PRIORITY_LABEL, type Group, type Priority, type Subtask, type Ticket } from '../api'
import { Notice, RecordHeader } from '../Record'
import { readCustom, useFields } from '../fields'
import { CustomInputs } from '../FieldInputs'
import { ErrorLine, Loading } from '../RecordParts'

/** Adds a subtask to an incident or request (/subtasks/new?parent=INC0001001). */
export default function NewSubtask() {
  const [params] = useSearchParams()
  const parentRef = params.get('parent') ?? ''
  const navigate = useNavigate()
  const [parent, setParent] = useState<Ticket | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [groupId, setGroupId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const rules = useFields('subtasks', 'open')

  useEffect(() => {
    if (!parentRef) return
    api<Ticket>(`/tickets/${encodeURIComponent(parentRef)}`)
      .then((t) => {
        setParent(t)
        if (!t.canAddSubtask) setError('Subtasks are added to incidents and requests being worked, by people who can change them.')
      })
      .catch(() => setError('Ticket not found'))
    api<Group[]>('/groups').then(setGroups).catch(() => {})
  }, [parentRef])

  const group = groups.find((g) => g.id === groupId)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim()
    const body = {
      title: text('title'),
      description: text('description'),
      priority: text('priority'),
      assignedGroupId: groupId,
      assigneeId: text('assigneeId') || null,
      custom: readCustom(form, rules.custom),
    }
    setBusy(true)
    setError('')
    try {
      const created = await api<Subtask>(`/tickets/${parent!.number}/subtasks`, { body })
      navigate(`/subtasks/${created.number}`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not add the subtask')
      setBusy(false)
    }
  }

  return (
    <section className="narrow">
      <RecordHeader
        back={parent ? { to: `/tickets/${parent.number}`, label: parent.number } : { to: '/subtasks', label: 'Subtasks' }}
        title="New subtask"
        meta={parent ? `For ${parent.number}: ${parent.title}. It can’t be resolved until this subtask is complete or cancelled.` : undefined}
        related={[{ to: '/subtasks', label: 'All subtasks' }]}
      />
      {!parentRef ? (
        <ErrorLine>Open an incident or request and add the subtask from there.</ErrorLine>
      ) : !parent || !parent.canAddSubtask ? (
        error ? <ErrorLine>{error}</ErrorLine> : <Loading />
      ) : (
        <form className="form" onSubmit={submit}>
          <label>
            Title
            <input name="title" required minLength={3} maxLength={200} placeholder="Order the replacement laptop" />
          </label>
          {rules.show('description') && (
            <label>
              What needs doing?
              <textarea name="description" rows={4} maxLength={20000} required={rules.required('description')} />
            </label>
          )}
          <div className="form-row">
            <label>
              Assignment group
              <select required value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                <option value="" disabled>
                  Choose a group
                </option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
            {rules.show('assignee') && (
              <label>
                Assigned to
                <select name="assigneeId" key={groupId} defaultValue="" required={rules.required('assignee')} disabled={!group}>
                  <option value="">{group ? 'Nobody yet (group queue)' : 'Choose a group first'}</option>
                  {group?.members
                    .filter((m) => m.active && m.works?.tickets !== false)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </div>
          <label>
            Priority
            <select name="priority" defaultValue={parent.priority}>
              {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <CustomInputs fields={rules.custom} required={rules.required} />
          <Notice error={error} />
          <div className="actions">
            <Link className="button secondary" to={`/tickets/${parent.number}`}>
              Cancel
            </Link>
            <button type="submit" disabled={busy}>
              {busy ? 'Adding…' : 'Add subtask'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
