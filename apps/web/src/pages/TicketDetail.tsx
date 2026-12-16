import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import {
  api,
  ApiError,
  formatDate,
  isStaffRoles,
  PRIORITY_LABEL,
  STATUS_LABEL,
  TYPE_LABEL,
  type Activity,
  type Category,
  type Group,
  type NoteKind,
  type Priority,
  type Ticket,
  type TicketStatus,
  type User,
} from '../api'

export default function TicketDetail() {
  const { ref = '' } = useParams()
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [error, setError] = useState('')

  const [version, setVersion] = useState(0)
  const reload = () => setVersion((v) => v + 1)

  useEffect(() => {
    let current = true
    const path = `/tickets/${encodeURIComponent(ref)}`
    Promise.all([api<Ticket>(path), api<Activity[]>(`${path}/activity`)])
      .then(([t, a]) => {
        if (!current) return
        setError('')
        setTicket(t)
        setActivity(a)
      })
      .catch((e) => {
        if (current) setError(e instanceof ApiError && e.status !== 500 ? 'Ticket not found' : 'Could not load the ticket')
      })
    return () => {
      current = false
    }
  }, [ref, version])

  if (error)
    return (
      <section>
        <p className="error">{error}</p>
        <Link to="/tickets">Back to tickets</Link>
      </section>
    )
  if (!ticket || (ref.toUpperCase() !== ticket.number && ref !== ticket.id)) return <p>Loading…</p>

  const labels = new Map(ticket.catalogItem?.formFields.map((f) => [f.key, f.label]))
  const formEntries = Object.entries(ticket.formData ?? {}).filter(([, v]) => v !== undefined && v !== '')

  return (
    <section className="detail">
      <Link className="back" to="/tickets">
        Back to tickets
      </Link>
      <div className="detail-head">
        <span className="number">{ticket.number}</span>
        <h1>{ticket.title}</h1>
        <div className="badges">
          <span className={`prio ${ticket.priority}`}>{ticket.priority}</span>
          <span className="muted">{TYPE_LABEL[ticket.type]}</span>
        </div>
      </div>

      <Journey status={ticket.status} />

      <Actions ticket={ticket} onChanged={reload} />

      <div className="detail-grid">
        <article>
          {ticket.status === 'on_hold' && ticket.onHoldReason && (
            <p className="callout">
              <strong>On hold:</strong> {ticket.onHoldReason}
            </p>
          )}
          {ticket.resolutionNote && (
            <p className="callout ok">
              <strong>Resolution:</strong> {ticket.resolutionNote}
            </p>
          )}

          <h2>Description</h2>
          {ticket.description ? <p className="prewrap">{ticket.description}</p> : <p className="muted">No description.</p>}

          {formEntries.length > 0 && (
            <>
              <h2>Request details</h2>
              <dl className="facts">
                {formEntries.map(([k, v]) => (
                  <div key={k}>
                    <dt>{labels.get(k) ?? k}</dt>
                    <dd>{typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}

          <h2>Activity</h2>
          <ol className="timeline">
            {activity.map((a) => (
              <li key={a.id}>
                <span className="when">{formatDate(a.createdAt)}</span>
                <span>
                  <strong>{a.actor?.name ?? 'System'}</strong> {describe(a)}
                </span>
              </li>
            ))}
          </ol>
        </article>

        <aside>
          {ticket.canEdit ? (
            <EditPanel key={ticket.updatedAt} ticket={ticket} onChanged={reload} />
          ) : (
            <dl className="facts">
              <Fact label="Assignment group" value={ticket.group?.name} />
              <Fact label="Assigned to" value={ticket.assignee?.name} />
              <Fact label="Category" value={ticket.category?.name} />
            </dl>
          )}
          <dl className="facts">
            <Fact label="Requester" value={`${ticket.requester.name} (${ticket.requester.email})`} />
            {ticket.createdBy.id !== ticket.requester.id && <Fact label="Raised by" value={ticket.createdBy.name} />}
            {ticket.catalogItem && <Fact label="Catalog item" value={ticket.catalogItem.name} />}
            <Fact label="Opened" value={formatDate(ticket.createdAt)} />
            {ticket.firstRespondedAt && <Fact label="First response" value={formatDate(ticket.firstRespondedAt)} />}
            {ticket.resolvedAt && <Fact label="Resolved" value={formatDate(ticket.resolvedAt)} />}
            {ticket.closedAt && <Fact label="Closed" value={formatDate(ticket.closedAt)} />}
          </dl>
        </aside>
      </div>
    </section>
  )
}

const NOTE_PROMPT: Record<NoteKind, string> = {
  reason: 'Why is it on hold?',
  resolution: 'How was it resolved?',
  comment: 'What is still wrong?',
}

function actionLabel(from: TicketStatus, to: TicketStatus) {
  if (to === 'in_progress') return from === 'assigned' ? 'Start work' : from === 'on_hold' ? 'Resume' : 'Reopen'
  if (to === 'on_hold') return 'Put on hold'
  if (to === 'resolved') return 'Resolve'
  if (to === 'closed') return 'Close ticket'
  return STATUS_LABEL[to]
}

function Actions({ ticket, onChanged }: { ticket: Ticket; onChanged: () => void }) {
  const [pending, setPending] = useState<{ to: TicketStatus; requires?: NoteKind } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!ticket.allowedTransitions.length) return null

  async function run(to: TicketStatus, note?: string) {
    setBusy(true)
    setError('')
    try {
      await api(`/tickets/${ticket.number}/transitions`, { body: { to, note } })
      setPending(null)
      onChanged()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not update the ticket.')
    } finally {
      setBusy(false)
    }
  }

  function submitNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    run(pending!.to, String(new FormData(event.currentTarget).get('note') ?? ''))
  }

  return (
    <div className="actionbar">
      {!pending &&
        ticket.allowedTransitions.map((t) => (
          <button
            key={t.to}
            className={t.to === 'resolved' || t.to === 'closed' ? '' : 'secondary'}
            disabled={busy}
            onClick={() => (t.requires ? setPending(t) : run(t.to))}
          >
            {actionLabel(ticket.status, t.to)}
          </button>
        ))}
      {pending && (
        <form className="noteform" onSubmit={submitNote}>
          <label>
            {NOTE_PROMPT[pending.requires!]}
            <textarea name="note" rows={3} required autoFocus maxLength={20000} />
          </label>
          <div className="row">
            <button type="submit" disabled={busy}>
              {actionLabel(ticket.status, pending.to)}
            </button>
            <button type="button" className="secondary" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  )
}

function EditPanel({ ticket, onChanged }: { ticket: Ticket; onChanged: () => void }) {
  const [categories, setCategories] = useState<Category[]>([])
  const [groups, setGroups] = useState<Group[]>([])
  const [agents, setAgents] = useState<User[]>([])
  const [groupId, setGroupId] = useState(ticket.group?.id ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<Category[]>('/categories').then(setCategories)
    api<Group[]>('/groups').then(setGroups)
    api<(User & { active: boolean })[]>('/users').then((u) => setAgents(u.filter((p) => p.active && isStaffRoles(p.roles))))
  }, [])

  // Only members of the chosen group can be assigned; with no group, any agent.
  const group = groups.find((g) => g.id === groupId)
  const people = group ? group.members.filter((m) => m.active) : agents

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (k: string) => String(form.get(k) ?? '') || undefined
    const body: Record<string, unknown> = {
      priority: value('priority'),
      categoryId: value('categoryId'),
      assignedGroupId: value('assignedGroupId'),
      assigneeId: value('assigneeId') ?? null,
    }
    setBusy(true)
    setError('')
    try {
      await api(`/tickets/${ticket.number}`, { method: 'PATCH', body })
      onChanged()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="edit" onSubmit={save}>
      <label>
        Priority
        <select name="priority" defaultValue={ticket.priority}>
          {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Category
        <select name="categoryId" defaultValue={ticket.category?.id ?? ''}>
          {!ticket.category && <option value="">Not set</option>}
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Assignment group
        <select name="assignedGroupId" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          {!ticket.group && <option value="">Not assigned</option>}
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Assigned to
        <select name="assigneeId" key={`${groupId}:${people.map((p) => p.id).join()}`} defaultValue={people.some((p) => p.id === ticket.assignee?.id) ? ticket.assignee!.id : ''}>
          <option value="">{groupId ? 'Nobody yet (group queue)' : 'Nobody yet'}</option>
          {people.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || !categories.length}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}

const FIELD_LABEL: Record<string, string> = {
  priority: 'priority',
  category: 'category',
  group: 'group',
  assignee: 'assignee',
}

function describe(a: Activity): string {
  const c = a.changes ?? {}
  if (a.action === 'created') return 'created the ticket'
  if (a.action === 'status_changed' && c.status) {
    const to = STATUS_LABEL[c.status.to as TicketStatus]
    const note = c.reason?.to ?? c.resolution?.to ?? c.comment?.to
    return `changed status from ${STATUS_LABEL[c.status.from as TicketStatus]} to ${to}${note ? `: “${String(note)}”` : ''}`
  }
  const parts = Object.entries(c).map(
    ([k, v]) => `${FIELD_LABEL[k] ?? k} ${v.from ? `from ${String(v.from)} ` : ''}to ${v.to ? String(v.to) : 'nobody'}`,
  )
  return `changed ${parts.join(', ')}`
}

function Fact({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value ?? <span className="muted">—</span>}</dd>
    </div>
  )
}

const STOPS: TicketStatus[] = ['new', 'assigned', 'in_progress', 'resolved', 'closed']
const STOP_OF: Partial<Record<TicketStatus, TicketStatus>> = { pending_approval: 'new', on_hold: 'in_progress', rejected: 'closed' }

/** The ticket's position along the flow: the one rich element on this page. */
function Journey({ status }: { status: TicketStatus }) {
  const at = STOPS.indexOf(STOP_OF[status] ?? status)
  return (
    <ol className="journey" aria-label={`Status: ${STATUS_LABEL[status]}`}>
      {STOPS.map((s, i) => {
        const now = i === at
        const cls = now ? (status === 'rejected' ? 'off' : 'now') : i < at ? 'done' : ''
        return (
          <li key={s} className={cls} aria-current={now ? 'step' : undefined}>
            <span>{now ? STATUS_LABEL[status] : STATUS_LABEL[s]}</span>
          </li>
        )
      })}
    </ol>
  )
}
