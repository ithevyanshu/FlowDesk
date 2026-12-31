import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { recordVisit } from '../nav/navStore'
import {
  api,
  ApiError,
  formatDate,
  PRIORITY_LABEL,
  SUBTASK_STATUS_LABEL,
  TYPE_LABEL,
  type Activity,
  type Group,
  type Priority,
  type Subtask,
  type SubtaskNote,
  type SubtaskStatus,
} from '../api'
import { readCustom, useFields } from '../fields'
import { TimeLog } from '../TimeLog'
import { CustomFacts, CustomInputs } from '../FieldInputs'
import { ErrorLine, Loading } from '../RecordParts'
import { RecordHeader } from '../Record'
import { useUnsaved, useWrite, type Unsaved } from '../unsaved'

/** One subtask: what it's for, who has it, where it stands, and its history. */
export default function SubtaskDetail() {
  const { ref = '' } = useParams()
  const [task, setTask] = useState<Subtask | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const rules = useFields('subtasks', task?.status)
  const unsaved = useUnsaved(task?.id, task?.updatedAt, reload)

  useEffect(() => {
    let current = true
    const path = `/subtasks/${encodeURIComponent(ref)}`
    Promise.all([api<Subtask>(path), api<Activity[]>(`${path}/activity`)])
      .then(([t, a]) => {
        if (!current) return
        setError('')
        setTask(t)
        setActivity(a)
      })
      .catch((e) => current && setError(e instanceof ApiError && e.status !== 500 ? 'Subtask not found' : 'Could not load the subtask'))
    return () => {
      current = false
    }
  }, [ref, version])

  useEffect(() => {
    if (task) recordVisit({ path: `/subtasks/${task.number}`, label: task.title, meta: task.number })
  }, [task])

  if (error)
    return (
      <section>
        <ErrorLine>{error}</ErrorLine>
        <Link to="/subtasks">Back to subtasks</Link>
      </section>
    )
  if (!task || (ref.toUpperCase() !== task.number && ref !== task.id)) return <Loading />

  return (
    <section className="detail">
      <RecordHeader
        back={{ to: '/subtasks', label: 'Subtasks' }}
        number={task.number}
        title={task.title}
        badges={
          <>
            <span className={`prio ${task.priority}`}>{task.priority}</span>
            <span className={`state sub-${task.status}`}>{SUBTASK_STATUS_LABEL[task.status]}</span>
            <span className="muted">
              Subtask of{' '}
              <Link to={`/tickets/${task.parent.number}`} title={task.parent.title}>
                {task.parent.number}
              </Link>
            </span>
          </>
        }
      />

      <Actions task={task} onChanged={reload} saveFirst={unsaved.saveFirst} />

      <div className="detail-grid">
        <article>
          {task.status === 'on_hold' && task.onHoldReason && (
            <p className="callout">
              <strong>On hold:</strong> {task.onHoldReason}
            </p>
          )}
          {task.closeNote && (
            <p className={task.status === 'complete' ? 'callout ok' : 'callout'}>
              <strong>{task.status === 'complete' ? 'Done:' : 'Cancelled:'}</strong> {task.closeNote}
            </p>
          )}
          <h2>Description</h2>
          {task.description ? <p className="prewrap">{task.description}</p> : <p className="muted">No description.</p>}
          <h2>Parent</h2>
          <p>
            <Link to={`/tickets/${task.parent.number}`}>{task.parent.number}</Link> {task.parent.title}
            <span className="muted"> ({TYPE_LABEL[task.parent.type]})</span>
          </p>
          <TimeLog key={task.id} number={task.number} />
          <h2>History</h2>
          <ol className="feed">
            {activity.map((a) => (
              <li key={a.id} className="event">
                <span>
                  <strong>{a.actor?.name ?? 'System'}</strong> {describe(a)}
                </span>
                <time className="when">{formatDate(a.createdAt)}</time>
              </li>
            ))}
          </ol>
        </article>

        <aside>
          {task.canEdit ? (
            <EditPanel key={unsaved.key} task={task} unsaved={unsaved} onChanged={reload} />
          ) : (
            <>
              <dl className="facts">
                <Fact label="Assignment group" value={task.group.name} />
                {rules.show('assignee') && <Fact label="Assigned to" value={task.assignee?.name} />}
              </dl>
              <CustomFacts fields={rules.custom} values={task.custom} />
            </>
          )}
          <dl className="facts">
            <Fact label="Created by" value={task.createdBy.name} />
            <Fact label="Opened" value={formatDate(task.createdAt)} />
            {task.closedAt && <Fact label={task.status === 'complete' ? 'Completed' : 'Cancelled'} value={formatDate(task.closedAt)} />}
          </dl>
        </aside>
      </div>
    </section>
  )
}

const NOTE_PROMPT: Record<SubtaskNote, string> = { reason: 'Why?', note: 'What was done?' }

function actionLabel(from: SubtaskStatus, to: SubtaskStatus) {
  if (to === 'in_progress') return from === 'open' ? 'Start work' : from === 'on_hold' ? 'Resume' : 'Reopen'
  if (to === 'on_hold') return 'Put on hold'
  if (to === 'complete') return 'Complete'
  return 'Cancel subtask'
}

function Actions({ task, onChanged, saveFirst }: { task: Subtask; onChanged: () => void; saveFirst: () => Promise<void> }) {
  const [pending, setPending] = useState<{ to: SubtaskStatus; requires?: SubtaskNote } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (!task.allowedTransitions.length) return null

  async function run(to: SubtaskStatus, note?: string) {
    setBusy(true)
    setError('')
    try {
      await saveFirst()
      await api(`/subtasks/${task.number}/transitions`, { body: { to, note } })
      setPending(null)
      onChanged()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update the subtask.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="actionbar">
      {!pending &&
        task.allowedTransitions.map((t) => (
          <button key={t.to} className={t.to === 'complete' ? '' : 'secondary'} disabled={busy} onClick={() => (t.requires ? setPending(t) : run(t.to))}>
            {actionLabel(task.status, t.to)}
          </button>
        ))}
      {pending && (
        <form
          className="noteform"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            void run(pending.to, String(new FormData(e.currentTarget).get('note') ?? ''))
          }}
        >
          <label>
            {NOTE_PROMPT[pending.requires!]}
            <textarea name="note" rows={3} required autoFocus maxLength={20000} />
          </label>
          <div className="row">
            <button type="submit" disabled={busy}>
              {actionLabel(task.status, pending.to)}
            </button>
            <button type="button" className="secondary" onClick={() => setPending(null)}>
              Back
            </button>
          </div>
        </form>
      )}
      <ErrorLine>{error}</ErrorLine>
    </div>
  )
}

function EditPanel({ task, unsaved, onChanged }: { task: Subtask; unsaved: Unsaved; onChanged: () => void }) {
  const [groups, setGroups] = useState<Group[]>([])
  const [groupId, setGroupId] = useState(task.group.id)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const rules = useFields('subtasks', task.status)

  useEffect(() => {
    api<Group[]>('/groups').then(setGroups).catch(() => {})
  }, [])
  const group = groups.find((g) => g.id === groupId)
  const people = group ? group.members.filter((m) => m.active && m.works?.tickets !== false) : []

  async function write(from: HTMLFormElement) {
    const form = new FormData(from)
    const text = (k: string) => String(form.get(k) ?? '').trim()
    const body = {
      title: text('title'),
      ...(rules.show('description') && { description: text('description') }),
      priority: text('priority'),
      assignedGroupId: groupId,
      ...(rules.show('assignee') && { assigneeId: text('assigneeId') || null }),
      custom: readCustom(form, rules.custom),
    }
    await api(`/subtasks/${task.number}`, { method: 'PATCH', body })
    unsaved.clear()
  }
  useWrite(unsaved, write)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true)
    setError('')
    try {
      await write(form)
      onChanged()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="edit" onSubmit={save} onChange={(e) => unsaved.mark(e.currentTarget)}>
      <label>
        Title
        <input name="title" required minLength={3} maxLength={200} defaultValue={task.title} />
      </label>
      {rules.show('description') && (
        <label>
          Description
          <textarea name="description" rows={3} maxLength={20000} defaultValue={task.description} required={rules.required('description')} />
        </label>
      )}
      <label>
        Priority
        <select name="priority" defaultValue={task.priority}>
          {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Assignment group
        <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          {!groups.length && <option value={task.group.id}>{task.group.name}</option>}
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
          <select
            name="assigneeId"
            key={`${groupId}:${people.map((p) => p.id).join()}`}
            defaultValue={people.some((p) => p.id === task.assignee?.id) ? task.assignee!.id : ''}
            required={rules.required('assignee')}
          >
            <option value="">Nobody yet (group queue)</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <CustomInputs fields={rules.custom} values={task.custom} required={rules.required} />
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}

function describe(a: Activity): string {
  const c = a.changes ?? {}
  if (a.action === 'created') return `added it to ${String(c.parent?.to)} for ${String(c.group?.to)}${c.assignee ? `, assigned to ${String(c.assignee.to)}` : ''}`
  if (a.action === 'status_changed' && c.status) {
    const note = c.note?.to ?? c.reason?.to
    return `changed status from ${SUBTASK_STATUS_LABEL[c.status.from as SubtaskStatus]} to ${SUBTASK_STATUS_LABEL[c.status.to as SubtaskStatus]}${note ? `: “${String(note)}”` : ''}`
  }
  const parts = Object.entries(c).map(([k, v]) => `${FIELD_LABEL[k] ?? k} ${v.from ? `from ${String(v.from)} ` : ''}to ${v.to === null || v.to === undefined ? 'nothing' : String(v.to)}`)
  return `changed ${parts.join(', ')}`
}

const FIELD_LABEL: Record<string, string> = { title: 'title', description: 'description', priority: 'priority', group: 'group', assignee: 'assignee' }

function Fact({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value ?? <span className="muted">Not set</span>}</dd>
    </div>
  )
}
