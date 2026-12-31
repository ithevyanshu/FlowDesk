import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useParams } from 'react-router'
import { Link } from '../nav/Link'
import { usePaths } from '../paths'
import { recordVisit } from '../nav/navStore'
import { ListTable } from '../ListTable'
import { ticketSlaColumns } from '../sla'
import { readCustom, useFields } from '../fields'
import { CustomFacts, CustomInputs } from '../FieldInputs'
import { CustomerFields, readCustomer } from '../CustomerInputs'
import { subtaskColumns } from '../subtasks'
import { problemState } from '../problems'
import { LinkedAssets } from '../LinkedAssets'
import { LinkedChanges } from '../LinkedChanges'
import { TimeLog } from '../TimeLog'
import { AffectedPeople, MergeTicket } from '../MergeTicket'
import { byRule, ErrorLine, LinkedRecords, Loading } from '../RecordParts'
import {
  type Activity,
  api,
  ApiError,
  type ApprovalChain,
  ATTACHMENT_ACCEPT,
  can,
  type Category,
  type Comment,
  formatDate,
  formatSize,
  type Group,
  isStaff,
  isStaffRoles,
  type LinkedTicket,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  type NoteKind,
  type Page,
  type Priority,
  PRIORITY_LABEL,
  readsTickets,
  STATUS_LABEL,
  type SubtaskListItem,
  type Ticket,
  type TicketStatus,
  TYPE_LABEL,
  type User,
} from '../api'
import { RecordHeader } from '../Record'
import { UserFact } from '../UserLink'
import { useUnsaved, useWrite, type Unsaved } from '../unsaved'

export default function TicketDetail({ user }: { user: User }) {
  const { ref = '' } = useParams()
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [comments, setComments] = useState<Comment[]>([])
  const [chain, setChain] = useState<ApprovalChain | null>(null)
  const [subtasks, setSubtasks] = useState<SubtaskListItem[] | null>(null)
  const [error, setError] = useState('')
  const readsSubtasks = can(user, 'subtasks', 'read')

  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const unsaved = useUnsaved(ticket?.id, ticket?.updatedAt, reload)

  useEffect(() => {
    let current = true
    const path = `/tickets/${encodeURIComponent(ref)}`
    Promise.all([
      api<Ticket>(path),
      api<Activity[]>(`${path}/activity`),
      api<Comment[]>(`${path}/comments`),
      api<ApprovalChain>(`${path}/approvals`),
      readsSubtasks ? api<Page<SubtaskListItem>>(`/subtasks?parent=${encodeURIComponent(ref)}&pageSize=100`).catch(() => null) : null,
    ])
      .then(([t, a, c, ch, st]) => {
        if (!current) return
        setError('')
        setTicket(t)
        setActivity(a)
        setComments(c)
        setChain(ch)
        setSubtasks(st?.items ?? null)
      })
      .catch((e) => {
        if (current) setError(e instanceof ApiError && e.status !== 500 ? 'Ticket not found' : 'Could not load the ticket')
      })
    return () => {
      current = false
    }
  }, [ref, version, readsSubtasks])

  const table = ticket?.type === 'service_request' ? 'requests' : 'incidents'
  const rules = useFields(table, ticket?.status)
  const subtaskFields = useFields('subtasks')

  // Name this ticket in History and Favorites by its title once it has loaded.
  useEffect(() => {
    if (ticket) recordVisit({ path: `/tickets/${ticket.number}`, label: ticket.title, meta: ticket.number })
  }, [ticket])

  if (error)
    return (
      <section>
        <ErrorLine>{error}</ErrorLine>
        <Link to="/tickets">Back to tickets</Link>
      </section>
    )
  if (!ticket || (ref.toUpperCase() !== ticket.number && ref !== ticket.id)) return <Loading />

  return (
    <section className="detail">
      <RecordHeader
        back={{ to: !readsTickets(user) ? '/tickets?requester=me' : ticket.type === 'incident' ? '/incidents' : '/requests', label: !readsTickets(user) ? 'My tickets' : ticket.type === 'incident' ? 'Incidents' : 'Service requests' }}
        number={ticket.number}
        title={ticket.title}
        badges={
          <>
            <span className={`prio ${ticket.priority}`}>{ticket.priority}</span>
            <span className="muted">{TYPE_LABEL[ticket.type]}</span>
          </>
        }
      />

      <Journey ticket={ticket} />

      <Actions ticket={ticket} onChanged={reload} saveFirst={unsaved.saveFirst}>
        {ticket.canMerge && <MergeTicket key={ticket.id} ticket={ticket} />}
        {ticket.canMerge && ticket.type === 'incident' && can(user, 'status_notices', 'create') && (
          <Link className="button secondary" to={`/status/new?${new URLSearchParams({ incident: ticket.number, title: ticket.title })}`}>
            Post a status notice
          </Link>
        )}
      </Actions>

      <div className="detail-grid">
        <article>
          {ticket.status === 'on_hold' && ticket.onHoldReason && (
            <p className="callout">
              <strong>On hold:</strong> {ticket.onHoldReason}
            </p>
          )}
          {chain && chain.steps.length > 0 && <Approval path={`/tickets/${ticket.number}`} active={ticket.status === 'pending_approval'} chain={chain} onDecided={reload} />}
          <Merges ticket={ticket} />
          {ticket.resolutionNote && !ticket.mergedInto && (
            <p className={ticket.resolvedAt ? 'callout ok' : 'callout'}>
              {/* Closed without being resolved: the note says it was cancelled. */}
              {ticket.resolvedAt && <strong>Resolution: </strong>}
              {ticket.resolutionNote}
            </p>
          )}

          {ticket.problem?.workaround && !LOCKED.includes(ticket.status) && (
            <p className="callout prewrap">
              <strong>Workaround</strong> from <Link to={`/problems/${ticket.problem.number}`}>{ticket.problem.number}</Link>: {ticket.problem.workaround}
            </p>
          )}

          {rules.show('description') && (
            <>
              <h2>Description</h2>
              {ticket.description ? <p className="prewrap">{ticket.description}</p> : <p className="muted">No description.</p>}
            </>
          )}

          <Answers ticket={ticket} />

          <h2>Conversation</h2>
          <Feed ticket={ticket} activity={activity} comments={comments} />
          {LOCKED.includes(ticket.status) ? (
            <p className="muted">This ticket is {STATUS_LABEL[ticket.status].toLowerCase()}, so nothing more can be added.</p>
          ) : (
            (ticket.canComment || ticket.canAddWorkNote) && <Composer ticket={ticket} staff={isStaff(user)} onSent={reload} />
          )}
          {isStaff(user) && <TimeLog key={ticket.id} number={ticket.number} onLogged={ticket.needsTime ? reload : undefined} />}
        </article>

        <aside>
          {ticket.canEdit ? (
            <EditPanel key={unsaved.key} me={user} ticket={ticket} rules={rules} unsaved={unsaved} onChanged={reload} />
          ) : (
            <>
              <dl className="facts">
                {rules.show('group') && <Fact label="Assignment group" value={ticket.group?.name} />}
                {rules.show('assignee') && <UserFact me={user} label="Assigned to" user={ticket.assignee} none="Not set" />}
                {rules.show('category') && <Fact label="Category" value={ticket.category?.name} />}
              </dl>
              <CustomFacts fields={rules.custom} values={ticket.custom} />
            </>
          )}
          <dl className="facts">
            {ticket.company && (
              <div>
                <dt>Company</dt>
                <dd>
                  <Link to={`/crm/companies/${ticket.company.number}`}>{ticket.company.name}</Link>
                </dd>
              </div>
            )}
            {ticket.contact && (
              <div>
                <dt>Contact</dt>
                <dd>
                  <Link to={`/crm/contacts/${ticket.contact.id}`}>{ticket.contact.name}</Link>
                </dd>
              </div>
            )}
            <UserFact me={user} label="Requester" user={ticket.requester} none="Not set">{`${ticket.requester.name} (${ticket.requester.email})`}</UserFact>
            {ticket.createdBy.id !== ticket.requester.id && <UserFact me={user} label="Raised by" user={ticket.createdBy} none="Not set" />}
            {ticket.catalogItem && <Fact label="Catalog item" value={ticket.catalogItem.name} />}
            <Fact label="Opened" value={formatDate(ticket.createdAt)} />
            {ticket.firstRespondedAt && <Fact label="First response" value={formatDate(ticket.firstRespondedAt)} />}
            {ticket.resolvedAt && <Fact label="Resolved" value={formatDate(ticket.resolvedAt)} />}
            {ticket.closedAt && <Fact label="Closed" value={formatDate(ticket.closedAt)} />}
          </dl>
          <AffectedPeople ticket={ticket} onChanged={reload} />
        </aside>
      </div>

      {subtasks && (subtasks.length > 0 || ticket.canAddSubtask) && (
        <section className="related-list" aria-labelledby="subtasks-title">
          <div className="related-list-head">
            <h2 id="subtasks-title">Subtasks</h2>
            <span className="related-list-actions">
              <Link to="/subtasks">All subtasks</Link>
              {ticket.canAddSubtask && (
                <Link className="button secondary" to={`/subtasks/new?parent=${ticket.number}`}>
                  New subtask
                </Link>
              )}
            </span>
          </div>
          <ListTable
            list="subtasks-related"
            columns={subtaskColumns(subtaskFields.info, false)}
            rows={subtasks}
            rowKey={(s) => s.id}
            empty="None yet. Hand part of the work to another group with a subtask: this ticket can’t be resolved until it’s done."
          />
        </section>
      )}

      {(ticket.parent || ticket.children.length > 0 || ticket.canLink) && <TicketLinks ticket={ticket} onChanged={reload} />}

      {can(user, 'assets', 'read') && <LinkedAssets record={ticket.number} />}

      {ticket.type === 'incident' && can(user, 'problems', 'read') && <TicketProblem ticket={ticket} user={user} onChanged={reload} />}

      {can(user, 'changes', 'read') && <LinkedChanges record={ticket.number} user={user} />}

      {ticket.slas.length > 0 && (
        <section className="related-list" aria-labelledby="ticket-slas-title">
          <div className="related-list-head">
            <h2 id="ticket-slas-title">SLAs</h2>
            {can(user, 'slas', 'read') && <Link to="/ticket-slas">All ticket SLAs</Link>}
          </div>
          <ListTable list="ticket-slas-related" columns={ticketSlaColumns(false)} rows={ticket.slas} rowKey={(s) => s.id} />
          {ticket.slas.some((s) => s.businessHours) && <p className="muted small">Working hours: Monday to Friday, 9:00 to 18:00 IST.</p>}
        </section>
      )}
    </section>
  )
}

/** The problem behind an incident: link one, change it, or raise a new one from here. */
function TicketProblem({ ticket, user, onChanged }: { ticket: Ticket; user: User; onChanged: () => void }) {
  const mayLink = can(user, 'problems', 'write') && (user.roles.includes('problem_manager') || (isStaff(user) && can(user, 'incidents', 'write')))
  const set = (problem: string | null) => api(`/tickets/${ticket.number}/problem`, { method: 'PUT', body: { problem } }).then(onChanged)
  return (
    <LinkedRecords
      id="problem-title"
      title="Problem"
      items={ticket.problem ? [ticket.problem] : []}
      to={(p) => `/problems/${p.number}`}
      state={problemState}
      empty="Not linked to a problem. Link one when other incidents share the same cause."
      addLabel={ticket.problem ? 'Change problem' : 'Link problem'}
      numberHint="PRB0001001"
      onAdd={mayLink ? set : undefined}
      onRemove={mayLink ? () => set(null) : undefined}
    >
      {!ticket.problem && can(user, 'problems', 'create') && mayLink && (
        <Link className="button secondary small" to={`/problems/new?incident=${ticket.number}`}>
          New problem
        </Link>
      )}
    </LinkedRecords>
  )
}

/**
 * Parent and child tickets: the other side of each link, with a way to set or remove it.
 * A parent can't be resolved while a child is still open.
 */
function TicketLinks({ ticket, onChanged }: { ticket: Ticket; onChanged: () => void }) {
  const [adding, setAdding] = useState<'parent' | 'child' | null>(null)
  const [ref, setRef] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(work: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await work()
      setAdding(null)
      setRef('')
      onChanged()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not change the link. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const path = `/tickets/${ticket.number}`
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const other = ref.trim().toUpperCase()
    if (!other) return
    void run(() =>
      adding === 'parent' ? api(`${path}/parent`, { method: 'PUT', body: { ticket: other } }) : api(`${path}/children`, { body: { ticket: other } }),
    )
  }
  const row = (t: LinkedTicket, remove?: () => void) => (
    <li key={t.id}>
      <Link to={`/tickets/${t.number}`}>{t.number}</Link>
      <span className="link-title">{t.title}</span>
      <span className={`state ${t.status}`}>{STATUS_LABEL[t.status]}</span>
      {ticket.canLink && remove && (
        <button type="button" className="link" disabled={busy} onClick={remove} aria-label={`Remove the link to ${t.number}`}>
          Remove
        </button>
      )}
    </li>
  )

  return (
    <section className="related-list ticket-links" aria-labelledby="links-title">
      <div className="related-list-head">
        <h2 id="links-title">Parent and child tickets</h2>
        {ticket.canLink && !adding && (
          <span className="related-list-actions">
            <button type="button" className="secondary small" onClick={() => setAdding('parent')}>
              {ticket.parent ? 'Change parent' : 'Set parent'}
            </button>
            <button type="button" className="secondary small" onClick={() => setAdding('child')}>
              Add child
            </button>
          </span>
        )}
      </div>
      {adding && (
        <form className="link-form" onSubmit={submit}>
          <label>
            {adding === 'parent' ? 'Parent ticket number' : 'Child ticket number'}
            <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="INC0001001" autoFocus required pattern="[A-Za-z]{3}[0-9]{7,}" title="A ticket number, such as INC0001001" />
          </label>
          <button type="submit" disabled={busy}>
            {adding === 'parent' ? 'Set parent' : 'Add child'}
          </button>
          <button type="button" className="secondary" onClick={() => (setAdding(null), setError(''))}>
            Cancel
          </button>
        </form>
      )}
      <ErrorLine>{error}</ErrorLine>
      <h3 className="link-heading">Parent</h3>
      {ticket.parent ? (
        <ul className="link-list">{row(ticket.parent, () => void run(() => api(`${path}/parent`, { method: 'DELETE' })))}</ul>
      ) : (
        <p className="muted small">None.</p>
      )}
      <h3 className="link-heading">Children</h3>
      {ticket.children.length ? (
        <ul className="link-list">{ticket.children.map((c) => row(c, () => void run(() => api(`${path}/children/${c.number}`, { method: 'DELETE' }))))}</ul>
      ) : (
        <p className="muted small">None. A parent can’t be resolved while one of its children is still open.</p>
      )}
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

export function Actions({ ticket, onChanged, saveFirst, children }: { ticket: Ticket; onChanged: () => void; saveFirst?: () => Promise<void>; children?: ReactNode }) {
  const [pending, setPending] = useState<{ to: TicketStatus; requires?: NoteKind } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  if (!ticket.allowedTransitions.length && !ticket.canCancel && !children) return null
  if (cancelling) return <CancelTicket ticket={ticket} onDone={onChanged} onKeep={() => setCancelling(false)} />
  // Resolving waits for the subtasks; the API says so too.
  const blocked = (to: TicketStatus) => to === 'resolved' && (ticket.openSubtasks.length > 0 || ticket.openChildren.length > 0 || ticket.needsTime)

  async function run(to: TicketStatus, note?: string) {
    setBusy(true)
    setError('')
    try {
      await saveFirst?.()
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
            disabled={busy || blocked(t.to)}
            onClick={() => (t.requires ? setPending(t) : run(t.to))}
          >
            {actionLabel(ticket.status, t.to)}
          </button>
        ))}
      {!pending && ticket.canCancel && (
        <button type="button" className="secondary" disabled={busy} onClick={() => setCancelling(true)}>
          Cancel ticket
        </button>
      )}
      {!pending && children}
      {!pending && ticket.allowedTransitions.some((t) => blocked(t.to)) && ticket.openSubtasks.length > 0 && (
        <p className="muted small action-note">
          Resolve once its subtasks are complete or cancelled: {ticket.openSubtasks.join(', ')}.
        </p>
      )}
      {!pending && ticket.allowedTransitions.some((t) => blocked(t.to)) && ticket.openChildren.length > 0 && (
        <p className="muted small action-note">Resolve once its child tickets are resolved: {ticket.openChildren.join(', ')}.</p>
      )}
      {!pending && ticket.needsTime && ticket.allowedTransitions.some((t) => t.to === 'resolved') && (
        <p className="muted small action-note">Resolve once the time spent is logged, below the conversation.</p>
      )}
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
      <ErrorLine>{error}</ErrorLine>
    </div>
  )
}

/** Whoever raised a ticket calls it off: asks first, since it can't be taken back. */
function CancelTicket({ ticket, onDone, onKeep }: { ticket: Ticket; onDone: () => void; onKeep: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim()
    setBusy(true)
    setError('')
    try {
      await api(`/tickets/${ticket.number}/cancel`, { body: reason ? { reason } : {} })
      onKeep()
      onDone()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not cancel the ticket. Try again.')
      setBusy(false)
    }
  }

  return (
    <div className="actionbar">
      <form className="noteform" onSubmit={submit}>
        <p>Work on this ticket stops, and it can’t be opened again.</p>
        <label>
          Why don’t you need it any more? (optional)
          <textarea name="reason" rows={3} autoFocus maxLength={2000} />
        </label>
        <div className="row">
          <button type="submit" disabled={busy}>
            {busy ? 'Cancelling…' : 'Cancel ticket'}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={onKeep}>
            Keep ticket
          </button>
        </div>
        <ErrorLine>{error}</ErrorLine>
      </form>
    </div>
  )
}

function EditPanel({ me, ticket, rules, unsaved, onChanged }: { me: User; ticket: Ticket; rules: ReturnType<typeof useFields>; unsaved: Unsaved; onChanged: () => void }) {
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
  const people = group ? group.members.filter((m) => m.active && m.works?.tickets !== false) : agents

  async function write(from: HTMLFormElement) {
    const form = new FormData(from)
    const value = (k: string) => String(form.get(k) ?? '') || undefined
    // Only the fields the access rules let this person change.
    const can = ticket.editable
    const body: Record<string, unknown> = {
      ...(can.priority && { priority: value('priority') }),
      ...(can.category && rules.show('category') && { categoryId: value('categoryId') }),
      ...(can.group && rules.show('group') && { assignedGroupId: value('assignedGroupId') }),
      ...(can.assignee && rules.show('assignee') && { assigneeId: value('assigneeId') ?? null }),
      ...(can.custom && rules.custom.length > 0 && { custom: readCustom(form, rules.custom) }),
    }
    if (can.company) {
      const { company, contactId } = await readCustomer(form)
      Object.assign(body, { company, ...(can.contact && { contactId }) })
    }
    await api(`/tickets/${ticket.number}`, { method: 'PATCH', body })
  }
  useWrite(unsaved, write)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true)
    setError('')
    try {
      await write(form)
      unsaved.clear()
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
        Priority
        <select name="priority" defaultValue={ticket.priority} disabled={!ticket.editable.priority}>
          {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
      </label>
      {rules.show('category') && (
        <label>
          Category
          {/* Keyed on the options: a default set before they load would select the first one. */}
          <select
            name="categoryId"
            key={categories.length}
            defaultValue={ticket.category?.id ?? ''}
            disabled={!ticket.editable.category}
            required={rules.required('category')}
          >
            {!ticket.category && <option value="">Not set</option>}
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label hidden={!rules.show('group')}>
        Assignment group
        <select name="assignedGroupId" value={groupId} onChange={(e) => setGroupId(e.target.value)} disabled={!ticket.editable.group}>
          {!ticket.group && <option value="">Not assigned</option>}
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label hidden={!rules.show('assignee')}>
        Assigned to
        <select
          name="assigneeId"
          key={`${groupId}:${people.map((p) => p.id).join()}`}
          defaultValue={people.some((p) => p.id === ticket.assignee?.id) ? ticket.assignee!.id : ''}
          disabled={!ticket.editable.assignee}
          required={rules.required('assignee') && rules.show('assignee')}
        >
          <option value="">{groupId ? 'Nobody yet (group queue)' : 'Nobody yet'}</option>
          {people.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      {ticket.editable.company && <CustomerFields me={me} company={ticket.company} contact={ticket.contact} contactOff={!ticket.editable.contact} />}
      <CustomInputs fields={rules.custom} values={ticket.custom} required={rules.required} disabled={!ticket.editable.custom} />
      <ErrorLine>{error}</ErrorLine>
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
  if (a.action === 'customer_set') {
    const who = [c.company?.to, c.contact?.to].filter(Boolean).map(String)
    return a.actor ? `raised it for ${who.reverse().join(' at ')}` : `matched it to ${who.reverse().join(' at ')} from who the requester is`
  }
  if (a.action === 'approval_requested') return `asked for approval from ${((c.approvers?.to as string[] | undefined) ?? []).join(', then ')}`
  if (a.action === 'subtask_added') return `added subtask ${String(c.subtask?.to)} for ${String(c.group?.to)}`
  if (a.action === 'subtask_closed')
    return `${c.status?.to === 'complete' ? 'completed' : 'cancelled'} subtask ${String(c.subtask?.to)}`
  if (a.action === 'subtask_reopened') return `reopened subtask ${String(c.subtask?.to)}`
  if (a.action === 'parent_set') return c.parent?.from ? `moved it from parent ${String(c.parent.from)} to ${String(c.parent?.to)}` : `made ${String(c.parent?.to)} its parent`
  if (a.action === 'parent_removed') return `took it off parent ${String(c.parent?.from)}`
  if (a.action === 'child_added') return `added child ticket ${String(c.child?.to)}`
  if (a.action === 'child_removed') return `removed child ticket ${String(c.child?.from)}`
  if (a.action === 'problem_linked') return c.problem?.from ? `moved it from problem ${String(c.problem.from)} to ${String(c.problem.to)}` : `linked it to problem ${String(c.problem?.to)}`
  if (a.action === 'problem_unlinked') return `unlinked it from problem ${String(c.problem?.from)}`
  if (a.action === 'change_linked') return `linked it to change ${String(c.change?.to)}`
  if (a.action === 'change_unlinked') return `unlinked it from change ${String(c.change?.from)}`
  if (a.action === 'asset_linked') return `linked asset ${String(c.asset?.to)}`
  if (a.action === 'asset_unlinked') return `unlinked asset ${String(c.asset?.from)}`
  if (a.action === 'cancelled') return `cancelled the ticket${c.reason ? `: “${String(c.reason.to)}”` : ''}`
  if (a.action === 'merged') return `merged ${String(c.duplicate?.to)} into this ticket`
  if (a.action === 'merged_into')
    return c.status ? `closed it as a duplicate of ${String(c.survivor?.to)}` : `moved it on to ${String(c.survivor?.to)}, which ${String(c.survivor?.from)} was merged into`
  if (a.action === 'affected_added') return `added ${String(c.person?.to)} as affected`
  if (a.action === 'affected_removed') return `removed ${String(c.person?.from)} as affected`
  if (a.action === 'auto_approved') return 'approved the request automatically: the item has no approver'
  if (a.action === 'approved' || a.action === 'rejected')
    return `${a.action} step ${String(c.step?.to)}${c.comment ? `: “${String(c.comment.to)}”` : ''}`
  if (a.action === 'sla_warning' || a.action === 'sla_breached') {
    const clock = c.sla?.to === 'response' ? 'first response' : 'resolution'
    const what = a.action === 'sla_warning' ? `flagged the ${clock} target as at risk` : `recorded a breach of the ${clock} target`
    return `${what}${c.escalatedTo ? `, and escalated to ${String(c.escalatedTo.to)}` : ''}`
  }
  if (a.action === 'status_changed' && c.status) {
    const to = STATUS_LABEL[c.status.to as TicketStatus]
    // A reopen's comment appears in the conversation itself.
    const note = c.reason?.to ?? c.resolution?.to
    return `changed status from ${STATUS_LABEL[c.status.from as TicketStatus]} to ${to}${c.because ? ` with ${String(c.because.to)}` : ''}${note ? `: “${String(note)}”` : ''}`
  }
  const parts = Object.entries(c).map(
    ([k, v]) => `${FIELD_LABEL[k] ?? k} ${v.from ? `from ${String(v.from)} ` : ''}to ${v.to ? String(v.to) : k === 'company' ? 'none' : 'nobody'}`,
  )
  return `changed ${parts.join(', ')}`
}

export function Fact({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value ?? <span className="muted">Not set</span>}</dd>
    </div>
  )
}

const STOPS: TicketStatus[] = ['new', 'assigned', 'in_progress', 'resolved', 'closed']
const STOP_OF: Partial<Record<TicketStatus, TicketStatus>> = { pending_approval: 'new', on_hold: 'in_progress', rejected: 'closed' }

/** The ticket's position along the flow: the one rich element on this page. */
/** Closed without being resolved (cancelled, or a duplicate): which stops it made in between isn't shown. */
export function Journey({ ticket: { status, resolvedAt } }: { ticket: Ticket }) {
  const cut = status === 'closed' && !resolvedAt
  const stops: TicketStatus[] = cut ? ['new', 'closed'] : STOPS
  const at = stops.indexOf(STOP_OF[status] ?? status)
  return (
    <ol className="journey" aria-label={`Status: ${STATUS_LABEL[status]}`}>
      {stops.map((s, i) => {
        const now = i === at
        const cls = now ? (status === 'rejected' || cut ? 'off' : 'now') : i < at ? 'done' : ''
        return (
          <li key={s} className={cls} aria-current={now ? 'step' : undefined}>
            <span>{now ? STATUS_LABEL[status] : STATUS_LABEL[s]}</span>
          </li>
        )
      })}
    </ol>
  )
}

/** Where a duplicate went, or which duplicates came in. */
export function Merges({ ticket }: { ticket: Ticket }) {
  const { ticket: to } = usePaths()
  if (ticket.mergedInto)
    return (
      <p className="callout">
        <strong>Duplicate</strong> of <Link to={to(ticket.mergedInto.number)}>{ticket.mergedInto.number}</Link>: {ticket.mergedInto.title}. Follow it there.
      </p>
    )
  if (!ticket.merged.length) return null
  return (
    <p className="callout">
      <strong>Merged:</strong>{' '}
      {ticket.merged.map((m, i) => (
        <span key={m.id}>
          {i > 0 && ', '}
          <Link to={to(m.number)} title={m.title}>
            {m.number}
          </Link>
        </span>
      ))}
    </p>
  )
}

export const LOCKED: TicketStatus[] = ['closed', 'rejected']

type FeedItem = { at: string; key: string } & ({ kind: 'comment'; comment: Comment } | { kind: 'event'; event: Activity })

/** Replies, work notes and history in one stream, oldest first. */
export function Feed({ ticket, activity, comments }: { ticket: Ticket; activity: Activity[]; comments: Comment[] }) {
  const items: FeedItem[] = [
    ...comments.map((c): FeedItem => ({ kind: 'comment', comment: c, at: c.createdAt, key: `c${c.id}` })),
    ...activity.map((a): FeedItem => ({ kind: 'event', event: a, at: a.createdAt, key: `a${a.id}` })),
  ].sort((x, y) => x.at.localeCompare(y.at))

  return (
    <ol className="feed">
      {items.map((item) =>
        item.kind === 'event' ? (
          <li key={item.key} className="event">
            <span>
              <strong>{item.event.actor?.name ?? 'System'}</strong> {byRule(item.event) ?? describe(item.event)}
            </span>
            <time className="when">{formatDate(item.at)}</time>
          </li>
        ) : (
          <li key={item.key} className={item.comment.internal ? 'note internal' : 'note'}>
            <header>
              <strong>{item.comment.author.name}</strong>
              {item.comment.mergedFrom && <span className="tag">From {item.comment.mergedFrom}</span>}
              {item.comment.internal && <span className="tag">Work note, staff only</span>}
              <time className="when">{formatDate(item.at)}</time>
            </header>
            {item.comment.body && <p className="prewrap">{item.comment.body}</p>}
            {item.comment.attachments.length > 0 && (
              <ul className="files">
                {item.comment.attachments.map((f) => (
                  <li key={f.id}>
                    <a href={`/api/tickets/${ticket.number}/attachments/${f.id}`} target="_blank" rel="noreferrer">
                      {f.fileName}
                    </a>
                    <span className="muted">{formatSize(f.sizeBytes)}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ),
      )}
    </ol>
  )
}

/** Writes a reply (or, for staff, a work note) with up to five files. */
/** What the requester filled in on the catalog item's form. */
export function Answers({ ticket }: { ticket: Ticket }) {
  const labels = new Map(ticket.catalogItem?.formFields.map((f) => [f.key, f.label]))
  const entries = Object.entries(ticket.formData ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '')
  if (!entries.length) return null
  return (
    <>
      <h2>Request details</h2>
      <dl className="facts">
        {entries.map(([k, v]) => (
          <div key={k}>
            <dt>{labels.get(k) ?? k}</dt>
            <dd>{typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

export function Composer({ ticket, staff, onSent }: { ticket: Ticket; staff: boolean; onSent: () => void }) {
  const [internal, setInternal] = useState(!ticket.canComment)
  const [files, setFiles] = useState<File[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)

  function pick(list: FileList | null) {
    setError('')
    const chosen = [...files, ...Array.from(list ?? [])]
    const big = chosen.find((f) => f.size > MAX_ATTACHMENT_BYTES)
    if (big) setError(`${big.name} is over ${formatSize(MAX_ATTACHMENT_BYTES)}`)
    else if (chosen.length > MAX_ATTACHMENTS) setError(`Attach up to ${MAX_ATTACHMENTS} files`)
    else setFiles(chosen)
    if (picker.current) picker.current.value = ''
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const text = String(new FormData(form).get('body') ?? '').trim()
    if (!text && !files.length) return setError('Write a message or attach a file')
    const body = new FormData()
    body.set('body', text)
    body.set('internal', String(internal))
    files.forEach((f) => body.append('files', f))
    setBusy(true)
    setError('')
    try {
      await api(`/tickets/${ticket.number}/comments`, { body })
      form.reset()
      setFiles([])
      onSent()
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 415
          ? 'That file type isn’t allowed. Attach images, PDFs, text, CSV or Office files.'
          : e instanceof ApiError
            ? e.message
            : 'Could not send. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className={internal ? 'composer internal' : 'composer'} onSubmit={send}>
      {ticket.canComment && ticket.canAddWorkNote && (
        <div className="tabs" role="tablist" aria-label="Who sees this">
          <button type="button" role="tab" aria-selected={!internal} className={internal ? 'tab' : 'tab active'} onClick={() => setInternal(false)}>
            Reply to requester
          </button>
          <button type="button" role="tab" aria-selected={internal} className={internal ? 'tab active' : 'tab'} onClick={() => setInternal(true)}>
            Work note
          </button>
        </div>
      )}
      <label className="sr-only" htmlFor="composer-body">
        {internal ? 'Work note' : 'Reply'}
      </label>
      <textarea
        id="composer-body"
        name="body"
        rows={4}
        maxLength={10000}
        placeholder={internal ? 'Only agents, managers and admins see work notes' : staff ? 'The requester sees this reply' : 'Add details or answer a question'}
      />
      {files.length > 0 && (
        <ul className="files pending">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <span>{f.name}</span>
              <span className="muted">{formatSize(f.size)}</span>
              <button type="button" className="link" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <ErrorLine>{error}</ErrorLine>
      <div className="composer-actions">
        <input ref={picker} id="composer-files" type="file" multiple accept={ATTACHMENT_ACCEPT} hidden onChange={(e) => pick(e.target.files)} />
        <button type="button" className="secondary" disabled={files.length >= MAX_ATTACHMENTS} onClick={() => picker.current?.click()}>
          Attach files
        </button>
        <button type="submit" disabled={busy}>
          {busy ? 'Sending…' : internal ? 'Add work note' : staff ? 'Send reply' : 'Send'}
        </button>
      </div>
    </form>
  )
}

const STEP_LABEL: Record<ApprovalChain['steps'][number]['state'], string> = {
  pending: 'Waiting',
  approved: 'Approved',
  rejected: 'Rejected',
  skipped: 'Not needed',
}

/** The request's approval chain, and the decision form for whoever's step is next. */
/**
 * Who approves a request or a change, and the decision box for whoever's turn it is. A request's
 * approvers go one after another; a change's board decides together.
 */
export function Approval({ path, active, chain, onDecided }: { path: string; active: boolean; chain: ApprovalChain; onDecided: () => void }) {
  const [comment, setComment] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const together = chain.needed !== undefined
  const next = together ? undefined : chain.steps.find((s) => s.state === 'pending')

  async function decide(decision: 'approve' | 'reject') {
    if (decision === 'reject' && !comment.trim()) return setError('Give a reason for rejecting')
    setBusy(true)
    setError('')
    try {
      await api(`${path}/approvals`, { body: { decision, comment: comment.trim() || undefined } })
      onDecided()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save your decision')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="approval" aria-labelledby="approval-title">
      <h2 id="approval-title">Approval</h2>
      {together && active && (
        <p className="muted small">
          {chain.needed === chain.steps.length
            ? 'Everyone here has to approve it.'
            : `${chain.needed} of these ${chain.steps.length} people ${chain.needed === 1 ? 'has' : 'have'} to approve it.`}{' '}
          One rejection sends it back.
        </p>
      )}
      <ol className={together ? 'chain together' : 'chain'}>
        {chain.steps.map((s) => (
          <li key={s.id} className={s === next ? `${s.state} current` : s.state}>
            <span className="approver-name">{s.approver.name}</span>
            <span className="step-state">
              {(s === next || (together && s.state === 'pending')) && active ? 'Deciding now' : STEP_LABEL[s.state]}
              {s.decidedAt && <time className="when"> {formatDate(s.decidedAt)}</time>}
            </span>
            {s.comment && <p className="prewrap">{s.comment}</p>}
          </li>
        ))}
      </ol>
      {chain.canDecide && (
        <div className="decide">
          <label htmlFor="approval-comment">Comment (required to reject)</label>
          <textarea id="approval-comment" rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
          <ErrorLine>{error}</ErrorLine>
          <div className="composer-actions">
            <button type="button" className="secondary danger" disabled={busy} onClick={() => decide('reject')}>
              Reject
            </button>
            <button type="button" disabled={busy} onClick={() => decide('approve')}>
              Approve
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
