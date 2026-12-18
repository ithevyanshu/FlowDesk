import { useEffect, useId, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { api, STATUS_LABEL, type Page, type Ticket, type TicketListItem, type User } from './api'
import { ErrorLine, useRun } from './RecordParts'

const NUMBER = /^(INC|REQ)\d{7,}$/i

/** Closes a duplicate and carries on in the ticket it repeats, found by number or title. */
export function MergeTicket({ ticket }: { ticket: Ticket }) {
  const navigate = useNavigate()
  const list = useId()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [found, setFound] = useState<TicketListItem[]>([])
  const { busy, error, setError, run } = useRun(() => setOpen(false), 'Could not merge the tickets. Try again.')

  useEffect(() => {
    const q = text.trim()
    if (!open || q.length < 2) return
    let current = true
    const timer = setTimeout(() => {
      api<Page<TicketListItem>>(`/tickets?${new URLSearchParams({ type: ticket.type, status: 'new,pending_approval,assigned,in_progress,on_hold,resolved', q, pageSize: '10' })}`)
        .then((p) => current && setFound(p.items.filter((t) => t.id !== ticket.id)))
        .catch(() => {})
    }, 200)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [open, text, ticket.id, ticket.type])

  const typed = text.trim()
  const target = found.find((t) => t.number === typed.toUpperCase()) ?? (found.length === 1 && !NUMBER.test(typed) ? found[0] : undefined)

  function submit(event: FormEvent) {
    event.preventDefault()
    const into = target?.number ?? typed.toUpperCase()
    if (!NUMBER.test(into)) return setError('Pick a ticket from the list, or type its number')
    void run(async () => {
      const survivor = await api<Ticket>(`/tickets/${ticket.number}/merge`, { body: { into } })
      navigate(`/tickets/${survivor.number}`)
    })
  }

  if (!open)
    return (
      <button type="button" className="secondary" onClick={() => setOpen(true)}>
        Merge into…
      </button>
    )
  return (
    <form className="noteform" onSubmit={submit}>
      <label>
        Which ticket does {ticket.number} repeat?
        <input list={list} value={text} onChange={(e) => setText(e.target.value)} placeholder="Number or title" autoComplete="off" autoFocus required maxLength={200} />
        <datalist id={list}>
          {found.map((t) => (
            <option key={t.id} value={t.number}>
              {t.title} ({STATUS_LABEL[t.status]})
            </option>
          ))}
        </datalist>
      </label>
      {target && (
        <p className="small">
          <strong>{target.number}</strong> {target.title}, {STATUS_LABEL[target.status].toLowerCase()}
        </p>
      )}
      <p className="hint">
        {ticket.number} is closed for good. Its conversation, files, subtasks and child tickets go to the other ticket, and {ticket.requester.name} is emailed where to follow it.
      </p>
      <ErrorLine>{error}</ErrorLine>
      <div className="row">
        <button type="submit" disabled={busy}>
          {target ? `Merge into ${target.number}` : 'Merge'}
        </button>
        <button type="button" className="secondary" onClick={() => (setOpen(false), setText(''), setError(''))}>
          Cancel
        </button>
      </div>
    </form>
  )
}

/** People the ticket affects besides its requester: they can follow it and reply. */
export function AffectedPeople({ ticket, onChanged }: { ticket: Ticket; onChanged: () => void }) {
  const [adding, setAdding] = useState(false)
  const [people, setPeople] = useState<(User & { active: boolean })[]>([])
  const { busy, error, setError, run } = useRun(() => (setAdding(false), onChanged()), 'Could not change who is affected. Try again.')
  useEffect(() => {
    if (adding)
      api<(User & { active: boolean })[]>('/users')
        .then(setPeople)
        .catch(() => {})
  }, [adding])
  if (!ticket.affected.length && !ticket.canMerge) return null
  const path = `/tickets/${ticket.number}/affected`
  const on = new Set([ticket.requester.id, ...ticket.affected.map((p) => p.id)])
  return (
    <section className="affected-people" aria-labelledby="affected-title">
      <div className="related-list-head">
        <h3 id="affected-title">Also affected</h3>
        {ticket.canMerge && !adding && (
          <button type="button" className="secondary small" onClick={() => setAdding(true)}>
            Add person
          </button>
        )}
      </div>
      {ticket.affected.length ? (
        <ul>
          {ticket.affected.map((p) => (
            <li key={p.id}>
              <span title={p.email}>{p.name}</span>
              {ticket.canMerge && (
                <button type="button" className="link" disabled={busy} onClick={() => void run(() => api(`${path}/${p.id}`, { method: 'DELETE' }))} aria-label={`Remove ${p.name}`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !adding && <p className="muted small">Nobody else. People you add can follow the ticket and reply.</p>
      )}
      {adding && (
        <form
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const userId = String(new FormData(e.currentTarget).get('userId'))
            void run(() => api(path, { body: { userId } }))
          }}
        >
          <label>
            Person
            <select name="userId" required defaultValue="" key={people.length}>
              <option value="">Choose a person</option>
              {people
                .filter((p) => p.active && !on.has(p.id))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.email})
                  </option>
                ))}
            </select>
          </label>
          <div className="row">
            <button type="submit" disabled={busy}>
              Add
            </button>
            <button type="button" className="secondary" onClick={() => (setAdding(false), setError(''))}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <ErrorLine>{error}</ErrorLine>
    </section>
  )
}
