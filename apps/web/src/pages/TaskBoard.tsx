import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ListFilter } from 'lucide-react'
import {
  api,
  ApiError,
  can,
  formatDate,
  SLA_LABEL,
  STATUS_LABEL,
  SUBTASK_STATUS_LABEL,
  type Page,
  type Priority,
  type SubtaskListItem,
  type TicketListItem,
  type TicketType,
  type User,
} from '../api'
import { RecordHeader } from '../Record'
import { useFields } from '../fields'
import { decodeConditions, encodeConditions, type Condition } from '../conditions'
import { FilterBuilder, FilterCrumbs } from '../FilterBuilder'
import { subtaskFilterFields, ticketFilterFields } from '../filterFields'

type Source = 'incident' | 'service_request' | 'subtask'
type LaneField = 'status' | 'priority'
type Note = 'reason' | 'resolution' | 'comment' | 'note'

/** One card: a ticket or a subtask, as the board needs it. */
interface Card {
  id: string
  number: string
  title: string
  status: string
  priority: Priority
  who: string | null
  /** Subtasks: the ticket they belong to. */
  parent?: string
  sla?: TicketListItem['sla']
  moves: { to: string; requires?: Note }[]
}

const SOURCES: { value: Source; label: string; table: 'incidents' | 'requests' | 'subtasks' }[] = [
  { value: 'incident', label: 'Incidents', table: 'incidents' },
  { value: 'service_request', label: 'Service requests', table: 'requests' },
  { value: 'subtask', label: 'Subtasks', table: 'subtasks' },
]

/** The statuses a board shows as lanes: work still moving, and what was just finished. */
const STATUS_LANES: Record<'ticket' | 'subtask', { value: string; label: string }[]> = {
  ticket: (['new', 'pending_approval', 'assigned', 'in_progress', 'on_hold', 'resolved'] as const).map((s) => ({ value: s, label: STATUS_LABEL[s] })),
  subtask: (['open', 'in_progress', 'on_hold', 'complete'] as const).map((s) => ({ value: s, label: SUBTASK_STATUS_LABEL[s] })),
}
const PRIORITY_LANES = (['P1', 'P2', 'P3', 'P4'] as const).map((p) => ({ value: p, label: p }))
/** Priority lanes hold work that's still open, where priority can change. */
const OPEN_STATUSES = { ticket: 'new,pending_approval,assigned,in_progress,on_hold', subtask: 'open,in_progress,on_hold' }
const EDITABLE = { ticket: ['new', 'assigned', 'in_progress', 'on_hold'], subtask: ['open', 'in_progress', 'on_hold'] }

const QUEUES = [
  { label: 'My groups', group: 'mine', assignee: '' },
  { label: 'Assigned to me', group: '', assignee: 'me' },
  { label: 'My groups, unassigned', group: 'mine', assignee: 'none' },
  { label: 'Everything I can see', group: '', assignee: '' },
]

const NOTE_LABEL: Record<Note, string> = {
  reason: 'Reason',
  resolution: 'Resolution note',
  comment: 'Comment for the record',
  note: 'What was done',
}

/** At most this many cards load at once: the newest first. */
const LIMIT = 100

/** Loads a board's cards: one page, the newest first. */
async function fetchCards(source: Source, laneField: LaneField, queue: (typeof QUEUES)[number], filter: string): Promise<{ cards: Card[]; total: number }> {
  const kind = source === 'subtask' ? 'subtask' : 'ticket'
  const query = new URLSearchParams({
    pageSize: String(LIMIT),
    status: laneField === 'priority' ? OPEN_STATUSES[kind] : STATUS_LANES[kind].map((l) => l.value).join(','),
    ...(queue.group && { group: queue.group }),
    ...(queue.assignee && { assignee: queue.assignee }),
    ...(filter && { filter }),
  })
  if (kind === 'subtask') {
    const page = await api<Page<SubtaskListItem>>(`/subtasks?${query}`)
    return {
      total: page.total,
      cards: page.items.map((s) => ({ id: s.id, number: s.number, title: s.title, status: s.status, priority: s.priority, who: s.assigneeName ?? s.groupName, parent: s.parent.number, moves: s.moves ?? [] })),
    }
  }
  query.set('type', source)
  const page = await api<Page<TicketListItem>>(`/tickets?${query}`)
  return {
    total: page.total,
    cards: page.items.map((t) => ({ id: t.id, number: t.number, title: t.title, status: t.status, priority: t.priority, who: t.assigneeName ?? t.groupName, sla: t.sla, moves: t.moves ?? [] })),
  }
}

/**
 * The task board: open work as cards in lanes, by status or priority. Dragging a card to another
 * lane changes it, within the same rules as the ticket's own page; each card's Move menu does
 * the same from the keyboard.
 */
export default function TaskBoard({ user }: { user: User }) {
  const [params, setParams] = useSearchParams()
  const sources = SOURCES.filter((s) => can(user, s.table, 'read'))
  const source = sources.find((s) => s.value === params.get('source')) ?? sources[0]
  const sourceValue = source?.value
  const kind = sourceValue === 'subtask' ? 'subtask' : 'ticket'
  const laneField: LaneField = params.get('lanes') === 'priority' ? 'priority' : 'status'
  const queueIndex = QUEUES[Number(params.get('queue') ?? 0)] ? Number(params.get('queue') ?? 0) : 0
  const filter = params.get('filter') ?? ''

  const { info } = useFields(source?.table ?? 'incidents')
  const fields = kind === 'subtask' ? subtaskFilterFields(info) : ticketFilterFields(user, sourceValue as TicketType, info)
  const conditions = decodeConditions(filter, fields)
  const [building, setBuilding] = useState(false)

  const [cards, setCards] = useState<Card[] | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [dragging, setDragging] = useState<Card | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [pending, setPending] = useState<{ card: Card; to: string; requires: Note } | null>(null)
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)

  const lanes = laneField === 'priority' ? PRIORITY_LANES : STATUS_LANES[kind]

  // Bumped after a move, to load the board again with each card's new moves.
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!sourceValue) return
    let cancelled = false
    fetchCards(sourceValue, laneField, QUEUES[queueIndex], filter)
      .then((r) => {
        if (cancelled) return
        setCards(r.cards)
        setTotal(r.total)
        setError('')
      })
      .catch((e) => !cancelled && setError(e instanceof ApiError ? e.message : 'Could not load the board.'))
    return () => {
      cancelled = true
    }
  }, [sourceValue, laneField, queueIndex, filter, version])

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next)
  }

  /** The lanes a card may move to, and the note each needs. */
  const targets = (card: Card): { value: string; requires?: Note }[] => {
    if (laneField === 'priority') return EDITABLE[kind].includes(card.status) ? PRIORITY_LANES.filter((l) => l.value !== card.priority) : []
    return card.moves.filter((m) => lanes.some((l) => l.value === m.to)).map((m) => ({ value: m.to, requires: m.requires }))
  }
  const laneOf = (card: Card) => (laneField === 'priority' ? card.priority : card.status)
  const laneLabel = (value: string) => lanes.find((l) => l.value === value)?.label ?? value

  async function move(card: Card, to: string, note?: string) {
    const base = kind === 'subtask' ? `/subtasks/${card.number}` : `/tickets/${card.number}`
    setBusy(true)
    setError('')
    // The card moves at once; it goes back if the change is refused.
    const before = cards
    setCards((all) => all?.map((c) => (c.id === card.id ? { ...c, ...(laneField === 'priority' ? { priority: to as Priority } : { status: to }) } : c)) ?? null)
    try {
      if (laneField === 'priority') await api(base, { method: 'PATCH', body: { priority: to } })
      else await api(`${base}/transitions`, { body: { to, note } })
      setMessage(`${card.number} moved to ${laneLabel(to)}`)
      setPending(null)
      dialog.current?.close()
      setVersion((v) => v + 1)
    } catch (e) {
      setCards(before)
      setError(`${card.number}: ${e instanceof ApiError ? e.message : 'could not be moved.'}`)
    } finally {
      setBusy(false)
    }
  }

  /** Moves a card, asking first for the note the change needs. */
  const request = (card: Card, to: string) => {
    const target = targets(card).find((t) => t.value === to)
    if (!target) return
    if (target.requires) {
      setPending({ card, to, requires: target.requires })
      dialog.current?.showModal()
    } else void move(card, to)
  }

  const applyFilter = (next: Condition[]) => {
    setBuilding(false)
    update({ filter: encodeConditions(next) })
  }

  if (!source) return <p className="empty">You can’t see any work to put on a board.</p>

  return (
    <section className="board-page">
      <RecordHeader
        title="Task board"
        meta={cards ? `${total} ${total === 1 ? 'card' : 'cards'}${total > LIMIT ? `, the newest ${LIMIT} shown: filter to see the rest` : ''}` : undefined}
        related={[
          { to: kind === 'subtask' ? '/subtasks' : source.value === 'incident' ? '/incidents' : '/requests', label: `${source.label} as a list` },
        ]}
      />
      <div className="filters">
        <div className="tabs" role="tablist" aria-label="Cards">
          {sources.map((s) => (
            <button key={s.value} role="tab" aria-selected={s.value === source.value} className={s.value === source.value ? 'tab active' : 'tab'} onClick={() => update({ source: s.value, filter: '' })}>
              {s.label}
            </button>
          ))}
        </div>
        <label className="board-control">
          Lanes by
          <select value={laneField} onChange={(e) => update({ lanes: e.target.value === 'priority' ? 'priority' : '' })}>
            <option value="status">Status</option>
            <option value="priority">Priority</option>
          </select>
        </label>
        <select aria-label="Queue" value={queueIndex} onChange={(e) => update({ queue: e.target.value === '0' ? '' : e.target.value })}>
          {QUEUES.map((q, i) => (
            <option key={q.label} value={i}>
              {q.label}
            </option>
          ))}
        </select>
        <button type="button" className="secondary small filter-btn" aria-expanded={building} onClick={() => setBuilding((b) => !b)}>
          <ListFilter size={16} strokeWidth={1.5} aria-hidden="true" />
          Filter
        </button>
      </div>
      {conditions.length > 0 && !building && <FilterCrumbs fields={fields} conditions={conditions} onChange={applyFilter} onEdit={() => setBuilding(true)} />}
      {building && <FilterBuilder fields={fields} conditions={conditions} onApply={applyFilter} onCancel={() => setBuilding(false)} />}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {message}
      </p>
      {!cards && !error && <p className="muted">Loading…</p>}

      {cards && (
        <div className="board" style={{ gridTemplateColumns: `repeat(${lanes.length}, minmax(232px, 1fr))` }}>
          {lanes.map((lane) => {
            const laneCards = cards.filter((c) => laneOf(c) === lane.value)
            const allowed = dragging ? targets(dragging).some((t) => t.value === lane.value) : false
            const home = dragging && laneOf(dragging) === lane.value
            return (
              <section
                key={lane.value}
                className={`board-lane${dragging && !home ? (allowed ? ' drop-ok' : ' drop-no') : ''}${over === lane.value && allowed ? ' drop-over' : ''}`}
                aria-labelledby={`lane-${lane.value}`}
                onDragOver={(e) => {
                  if (!allowed) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  setOver(lane.value)
                }}
                onDragLeave={() => setOver((o) => (o === lane.value ? null : o))}
                onDrop={(e) => {
                  e.preventDefault()
                  const card = dragging
                  setDragging(null)
                  setOver(null)
                  if (card && allowed) request(card, lane.value)
                }}
              >
                <h2 id={`lane-${lane.value}`} className="board-lane-head">
                  {laneField === 'status' ? <span className={`state ${kind === 'subtask' ? 'sub-' : ''}${lane.value}`}>{lane.label}</span> : <span className={`prio ${lane.value}`}>{lane.label}</span>}
                  <span className="group-count">{laneCards.length}</span>
                </h2>
                <ol className="board-cards">
                  {laneCards.map((card) => {
                    const moves = targets(card)
                    return (
                      <li
                        key={card.id}
                        className={`board-card${dragging?.id === card.id ? ' dragging' : ''}${moves.length ? '' : ' fixed'}`}
                        draggable={moves.length > 0 && !busy}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move'
                          e.dataTransfer.setData('text/plain', card.number)
                          setDragging(card)
                        }}
                        onDragEnd={() => {
                          setDragging(null)
                          setOver(null)
                        }}
                      >
                        <div className="board-card-top">
                          <Link to={kind === 'subtask' ? `/subtasks/${card.number}` : `/tickets/${card.number}`}>{card.number}</Link>
                          {laneField === 'status' ? <span className={`prio ${card.priority}`}>{card.priority}</span> : <span className={`state ${kind === 'subtask' ? 'sub-' : ''}${card.status}`}>{kind === 'subtask' ? SUBTASK_STATUS_LABEL[card.status as keyof typeof SUBTASK_STATUS_LABEL] : STATUS_LABEL[card.status as keyof typeof STATUS_LABEL]}</span>}
                        </div>
                        <p className="board-card-title">{card.title}</p>
                        <div className="board-card-meta">
                          <span>{card.who ?? 'Unassigned'}</span>
                          {card.parent && <span>for {card.parent}</span>}
                          {card.sla && card.sla.state !== 'met' && (
                            <span className={`sla-due ${card.sla.state}`} title={SLA_LABEL[card.sla.state]}>
                              Due {formatDate(card.sla.dueAt)}
                            </span>
                          )}
                        </div>
                        {moves.length > 0 && (
                          <select
                            className="board-move"
                            aria-label={`Move ${card.number}`}
                            value=""
                            disabled={busy}
                            onChange={(e) => e.target.value && request(card, e.target.value)}
                          >
                            <option value="">Move to…</option>
                            {moves.map((m) => (
                              <option key={m.value} value={m.value}>
                                {laneLabel(m.value)}
                              </option>
                            ))}
                          </select>
                        )}
                      </li>
                    )
                  })}
                </ol>
                {laneCards.length === 0 && <p className="board-empty">Nothing here</p>}
              </section>
            )
          })}
        </div>
      )}

      <dialog ref={dialog} className="builder" aria-labelledby="board-note-title" onClose={() => setPending(null)}>
        {pending && (
          <form
            onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault()
              void move(pending.card, pending.to, String(new FormData(e.currentTarget).get('note') ?? ''))
            }}
          >
            <h2 id="board-note-title">
              Move {pending.card.number} to {laneLabel(pending.to)}
            </h2>
            <label>
              {NOTE_LABEL[pending.requires]}
              <textarea name="note" rows={4} required maxLength={20000} autoFocus />
            </label>
            <div className="builder-actions">
              <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <button type="submit" disabled={busy}>
                Move to {laneLabel(pending.to)}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  )
}
