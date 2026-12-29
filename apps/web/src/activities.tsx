import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { CalendarDays, CheckSquare, Mail, Phone, StickyNote, type LucideIcon } from 'lucide-react'
import { api, can, type Page, type User } from './api'
import type { ContactListItem } from './crm'
import { dayText } from './deals'
import { ErrorLine, useRun } from './RecordParts'
import { dayKey } from './time'

export type ActivityKind = 'call' | 'meeting' | 'email' | 'note' | 'task'
interface Mention {
  id: string
  name: string
}
/** Something done with a customer, or still to do. Not to be mistaken for `Activity` in api.ts, a line of a record's history. */
export interface CustomerActivity {
  id: string
  kind: ActivityKind
  title: string
  notes: string
  /** The customer sees it in their portal, with customerNote and never the notes. */
  shared: boolean
  customerNote: string
  /** Set when the customer sent it from their portal. */
  asked: 'question' | 'sales' | 'meeting' | 'correction' | null
  /** YYYY-MM-DD, as is doneOn: null while it's still to do. */
  dueDate: string | null
  doneOn: string | null
  deal: { id: string; number: string; title: string } | null
  company: (Mention & { number: string }) | null
  contact: Mention | null
  owner: Mention | null
  author: Mention
  canEdit: boolean
}

const KIND: Record<ActivityKind, { label: string; icon: LucideIcon; example: string }> = {
  call: { label: 'Call', icon: Phone, example: 'Asked about delivery dates' },
  meeting: { label: 'Meeting', icon: CalendarDays, example: 'Showed the new laptops' },
  email: { label: 'Email', icon: Mail, example: 'Sent the price list' },
  note: { label: 'Note', icon: StickyNote, example: 'Their budget year starts in April' },
  task: { label: 'Task', icon: CheckSquare, example: 'Prepare the offer' },
}

const ASKED = { question: 'Question', sales: 'Wants to buy', meeting: 'Wants a meeting', correction: 'Correction to their details' }

const today = () => dayKey(new Date())
export const isOverdue = (a: Pick<CustomerActivity, 'dueDate' | 'doneOn'>) => !a.doneOn && !!a.dueDate && a.dueDate < today()

function When({ activity: a }: { activity: CustomerActivity }) {
  if (a.doneOn) return <>{dayText(a.doneOn)}</>
  if (!a.dueDate) return <>No date</>
  if (isOverdue(a)) return <span className="sla-due breached">Due {dayText(a.dueDate)}, overdue</span>
  return a.dueDate === today() ? <strong>Due today</strong> : <>Due {dayText(a.dueDate)}</>
}

/** The record activities are on. Its company's number says whose contacts can be named. */
export interface AboutRecord {
  deal?: string
  company?: string
  contact?: string
  companyNumber?: string | null
  /** Who a new one is with, to begin with. */
  withContact?: Mention | null
}

const queryOf = ({ deal, company, contact }: AboutRecord) => new URLSearchParams(deal ? { deal } : company ? { company } : { contact: contact! }).toString()

/** What an activity is made of: to add one, or change one. */
function ActivityForm({ me, about, activity, onDone, onCancel }: { me: User; about: AboutRecord; activity?: CustomerActivity; onDone: () => void; onCancel: () => void }) {
  const [kind, setKind] = useState<ActivityKind>(activity?.kind ?? 'call')
  const [done, setDone] = useState(activity ? !!activity.doneOn : true)
  const [shared, setShared] = useState(activity?.shared ?? false)
  const [owners, setOwners] = useState<Mention[]>([])
  const [contacts, setContacts] = useState<Mention[]>([])
  const { busy, error, run } = useRun(onDone)
  const owner = activity ? activity.owner : me
  const picked = activity ? activity.contact : about.withContact
  const query = queryOf(about)
  const at = can(me, 'contacts', 'read') && !about.contact ? about.companyNumber : null
  useEffect(() => {
    let current = true
    api<Mention[]>(`/activities/owners?${query}`)
      .then((all) => current && setOwners(all))
      .catch(() => {})
    if (at)
      api<Page<ContactListItem>>(`/contacts?active=true&pageSize=100&company=${at}`)
        .then((page) => current && setContacts(page.items))
        .catch(() => {})
    return () => {
      current = false
    }
  }, [query, at])
  // Whoever it has now stays on offer, though they may have left since.
  const withCurrent = (all: Mention[], now?: Mention | null) => (now && !all.some((p) => p.id === now.id) ? [now, ...all] : all)
  const people = withCurrent(owners, owner)
  const there = withCurrent(contacts, picked)

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim()
    const day = text('day') || null
    const body = {
      kind,
      title: text('title'),
      notes: text('notes'),
      shared,
      ...(shared && { customerNote: text('customerNote') }),
      ...(done ? { doneOn: day ?? today() } : { doneOn: null, dueDate: day }),
      ownerId: text('ownerId') || null,
      ...(form.has('contactId') && { contactId: text('contactId') || null }),
    }
    void run(() =>
      activity
        ? api(`/activities/${activity.id}`, { method: 'PATCH', body })
        : api('/activities', { method: 'POST', body: { ...body, ...(about.deal ? { deal: about.deal } : about.company ? { company: about.company } : { contactId: about.contact }) } }),
    )
  }
  return (
    <form className="activity-form" onSubmit={save} aria-label={activity ? 'Change the activity' : 'New activity'}>
      <div className="activity-form-row">
        <label>
          Kind
          <select
            value={kind}
            onChange={(e) => {
              const next = e.target.value as ActivityKind
              setKind(next)
              // A task is something to do; the others are mostly written down afterwards.
              if (!activity) setDone(next !== 'task')
            }}
          >
            {Object.entries(KIND).map(([k, { label }]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          What
          <input name="title" required minLength={2} maxLength={200} defaultValue={activity?.title} placeholder={KIND[kind].example} autoFocus />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
        Already done
      </label>
      <div className="activity-form-row">
        <label>
          {done ? 'Done on' : 'Due'}
          <input key={String(done)} name="day" type="date" max={done ? today() : undefined} required={done} defaultValue={done ? (activity?.doneOn ?? today()) : (activity?.dueDate ?? '')} />
        </label>
        <label>
          Owner
          <select name="ownerId" key={people.length} defaultValue={owner?.id ?? ''}>
            <option value="">Nobody</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {there.length > 0 && !about.contact && (
          <label>
            With
            <select name="contactId" key={there.length} defaultValue={picked?.id ?? ''}>
              <option value="">Nobody in particular</option>
              {there.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label>
        Notes
        <textarea name="notes" rows={3} maxLength={20000} defaultValue={activity?.notes} />
      </label>
      {!activity?.asked && (
        <label className="check">
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
          Show it in the customer’s portal
        </label>
      )}
      {shared && (
        <label>
          {activity?.asked ? 'Answer for the customer' : 'Note for the customer'}
          <textarea name="customerNote" rows={3} maxLength={4000} defaultValue={activity?.customerNote} />
          <span className="hint">They see this, the title and the day, but not your notes above. {!activity?.asked && 'With a contact chosen, only that contact sees it; otherwise everyone at the company who has the portal.'}</span>
        </label>
      )}
      {!done && <p className="hint">Its owner is emailed on the day it’s due.</p>}
      <ErrorLine>{error}</ErrorLine>
      <div className="row">
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : activity ? 'Save' : 'Add activity'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

/** One activity, with what this person may do with it. `about` is the record it's shown on, which it then doesn't name. */
export function ActivityItem({ me, activity: a, about, onChanged, children }: { me: User; activity: CustomerActivity; about?: AboutRecord; onChanged: () => void; children?: ReactNode }) {
  const [editing, setEditing] = useState(false)
  const { busy, error, run } = useRun(onChanged)
  const Icon = KIND[a.kind].icon
  if (editing)
    return (
      <li>
        <ActivityForm
          me={me}
          about={{ ...(a.deal ? { deal: a.deal.number } : a.company ? { company: a.company.number } : { contact: a.contact?.id }), companyNumber: a.company?.number }}
          activity={a}
          onDone={() => {
            setEditing(false)
            onChanged()
          }}
          onCancel={() => setEditing(false)}
        />
      </li>
    )
  const facts: ReactNode[] = [
    a.deal && a.deal.number !== about?.deal && (
      <Link key="deal" to={`/crm/deals/${a.deal.number}`}>
        {a.deal.title}
      </Link>
    ),
    a.company && !about?.deal && a.company.number !== about?.company && (
      <Link key="company" to={`/crm/companies/${a.company.number}`}>
        {a.company.name}
      </Link>
    ),
    a.contact && a.contact.id !== about?.contact && (
      <span key="contact">
        with <Link to={`/crm/contacts/${a.contact.id}`}>{a.contact.name}</Link>
      </span>
    ),
    <span key="owner">{a.owner?.name ?? 'Nobody’s'}</span>,
  ]
  return (
    <li className={a.doneOn ? 'activity' : 'activity todo'}>
      <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
      <div className="activity-body">
        <p className="activity-title">
          <span className="muted">{KIND[a.kind].label}:</span> {a.title}
        </p>
        <p className="activity-facts muted small">
          <span>
            <When activity={a} />
          </span>
          {facts}
          {a.asked ? <span>Asked in the portal: {ASKED[a.asked]}</span> : a.shared && <span>The customer sees it</span>}
        </p>
        {a.notes && <p className="prewrap small">{a.notes}</p>}
        {a.shared && a.customerNote && (
          <p className="prewrap small">
            <span className="muted">For the customer:</span> {a.customerNote}
          </p>
        )}
        {children}
        <ErrorLine>{error}</ErrorLine>
      </div>
      {a.canEdit && (
        <div className="activity-actions">
          {!a.doneOn && (
            <button type="button" className="secondary small" disabled={busy} onClick={() => void run(() => api(`/activities/${a.id}`, { method: 'PATCH', body: { doneOn: today() } }))} aria-label={`Mark as done: ${a.title}`}>
              Mark as done
            </button>
          )}
          <button type="button" className="link" disabled={busy} onClick={() => setEditing(true)} aria-label={`Edit: ${a.title}`}>
            Edit
          </button>
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => window.confirm(`Delete “${a.title}”? This can’t be undone.`) && void run(() => api(`/activities/${a.id}`, { method: 'DELETE' }))}
            aria-label={`Delete: ${a.title}`}
          >
            Delete
          </button>
        </div>
      )}
    </li>
  )
}

const FEW = 10
const MOST = 100

/** Loads activities, soonest due first and then the latest done, a few at a time. */
export function useActivities(query: string, few = FEW) {
  const [loaded, setLoaded] = useState<{ query: string; page: Page<CustomerActivity> } | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [size, setSize] = useState(few)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  useEffect(() => {
    let current = true
    api<Page<CustomerActivity>>(`/activities?${query}&pageSize=${size}`)
      .then((page) => {
        if (!current) return
        setError('')
        setLoaded({ query, page })
      })
      .catch(() => current && setError('Could not load the activities. Reload the page to try again.'))
    return () => {
      current = false
    }
  }, [query, size, version])
  const page = loaded?.query === query ? loaded.page : null
  return { page, error, reload, more: page && page.total > page.items.length && size < MOST ? () => setSize(MOST) : null }
}

/** Everything done and still to do on a deal, a company or a contact, and a form to add to it. */
export function Timeline({ me, about, canAdd }: { me: User; about: AboutRecord; canAdd: boolean }) {
  const [adding, setAdding] = useState(false)
  const { page, error, reload, more } = useActivities(queryOf(about))
  const todo = page?.items.filter((a) => !a.doneOn) ?? []
  const done = page?.items.filter((a) => a.doneOn) ?? []
  const list = (items: CustomerActivity[]) => (
    <ul className="activity-list">
      {items.map((a) => (
        <ActivityItem key={a.id} me={me} activity={a} about={about} onChanged={reload} />
      ))}
    </ul>
  )
  return (
    <section className="related-list" aria-labelledby="timeline-title">
      <div className="related-list-head">
        <h2 id="timeline-title">Activities</h2>
        {canAdd && !adding && (
          <button type="button" className="secondary small" onClick={() => setAdding(true)}>
            Add activity
          </button>
        )}
      </div>
      {adding && (
        <ActivityForm
          me={me}
          about={about}
          onDone={() => {
            setAdding(false)
            reload()
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      <ErrorLine>{error}</ErrorLine>
      {page && !page.items.length && !adding && <p className="muted small">No calls, meetings or tasks yet.</p>}
      {todo.length > 0 && (
        <>
          <h3>To do</h3>
          {list(todo)}
        </>
      )}
      {done.length > 0 && (
        <>
          <h3>Done</h3>
          {list(done)}
        </>
      )}
      {more && (
        <button type="button" className="secondary small" onClick={more}>
          Show more
        </button>
      )}
      {page && !more && page.total > page.items.length && <p className="muted small">Showing {page.items.length} of {page.total}.</p>}
    </section>
  )
}
