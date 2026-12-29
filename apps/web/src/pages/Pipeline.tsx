import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Link } from '../nav/Link'
import { ListFilter } from 'lucide-react'
import { api, ApiError, can, isStaff, type Page, type User } from '../api'
import { Board } from '../Board'
import { decodeConditions, encodeConditions, type Condition } from '../conditions'
import { CloseDate, dealFilterFields, DealStageName, money, type Deal, type DealSummary } from '../deals'
import { useFields } from '../fields'
import { FilterBuilder, FilterCrumbs } from '../FilterBuilder'
import { RecordHeader } from '../Record'

/** Open deals shown at once, those due soonest first; and of those that ended, the latest few. */
const OPEN_LIMIT = 100
const ENDED_LIMIT = 20

const OWNERS = [
  { label: 'Every owner', value: '' },
  { label: 'My deals', value: 'me' },
  { label: 'Without an owner', value: 'none' },
]

/** The pipeline: deals as cards, a lane for each stage. Moving a card moves the deal, as on its own page. */
export default function Pipeline({ user }: { user: User }) {
  const [params, setParams] = useSearchParams()
  const owner = params.get('owner') ?? ''
  const filter = params.get('filter') ?? ''
  const { info } = useFields('deals')
  const fields = dealFilterFields(info)
  const conditions = decodeConditions(filter, fields)
  const [building, setBuilding] = useState(false)
  const [data, setData] = useState<{ cards: Deal[]; summary: DealSummary } | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState<{ card: Deal; to: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let current = true
    const shared = { ...(owner && { owner }), ...(filter && { filter }) }
    const list = (query: Record<string, string>) => api<Page<Deal>>(`/deals?${new URLSearchParams({ ...shared, ...query })}`)
    Promise.all([
      list({ kind: 'open', pageSize: String(OPEN_LIMIT) }),
      list({ kind: 'won,lost', sort: 'closed', dir: 'desc', pageSize: String(ENDED_LIMIT) }),
      api<DealSummary>(`/deals/summary?${new URLSearchParams(shared)}`),
    ])
      .then(([open, ended, summary]) => {
        if (!current) return
        setData({ cards: [...open.items, ...ended.items], summary })
        setError('')
      })
      .catch((e) => current && setError(e instanceof ApiError ? e.message : 'Could not load the pipeline.'))
    return () => {
      current = false
    }
  }, [owner, filter, version])

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next)
  }
  const applyFilter = (next: Condition[]) => {
    setBuilding(false)
    update({ filter: encodeConditions(next) })
  }
  const stages = data?.summary.stages ?? []
  const stageOf = (id: string) => stages.find((s) => s.id === id)!

  async function move(card: Deal, to: string, lostReason?: string) {
    setBusy(true)
    setError('')
    // The card moves at once; it goes back if the change is refused.
    const before = data
    setData((d) => d && { ...d, cards: d.cards.map((c) => (c.id === card.id ? { ...c, stage: stageOf(to) } : c)) })
    try {
      await api(`/deals/${card.number}`, { method: 'PATCH', body: { stageId: to, lostReason } })
      setMessage(`${card.number} moved to ${stageOf(to).name}`)
      dialog.current?.close()
      setVersion((v) => v + 1)
    } catch (e) {
      setData(before)
      dialog.current?.close()
      setError(`${card.number}: ${e instanceof ApiError ? e.message : 'could not be moved.'}`)
    } finally {
      setBusy(false)
    }
  }
  /** Moves a card, asking first why when it was lost. */
  const request = (card: Deal, to: string) => {
    if (stageOf(to).kind === 'lost') {
      setPending({ card, to })
      dialog.current?.showModal()
    } else void move(card, to)
  }

  const open = stages.filter((s) => s.kind === 'open')
  const count = open.reduce((n, s) => n + s.count, 0)
  const value = open.reduce((n, s) => n + Number(s.value), 0)
  const listOf = (stage: string) => `/crm/deals?${new URLSearchParams({ kind: '', stage, ...(owner && { owner }), ...(filter && { filter }) })}`
  return (
    <section className="board-page">
      <RecordHeader
        title="Pipeline"
        meta={data ? `${count} open ${count === 1 ? 'deal' : 'deals'} worth ${money(value, data.summary.currency)}` : undefined}
        actions={
          can(user, 'deals', 'create') && (
            <Link className="button" to="/crm/deals/new">
              New deal
            </Link>
          )
        }
        related={[
          { to: '/crm/deals', label: 'Deals as a list' },
          ...(user.roles.includes('admin') ? [{ to: '/crm/deal-stages', label: 'Deal stages' }] : []),
        ]}
      />
      <div className="filters">
        {isStaff(user) && (
          <select aria-label="Owner" value={owner} onChange={(e) => update({ owner: e.target.value })}>
            {!OWNERS.some((o) => o.value === owner) && <option value={owner}>One owner</option>}
            {OWNERS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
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
      {!data && !error && <p className="muted">Loading…</p>}

      {data && (
        <Board
          lanes={stages.map((s) => ({
            value: s.id,
            label: s.name,
            head: (
              <>
                <DealStageName stage={s} />
                <span className="group-count">{s.count}</span>
                <span className="lane-sum">{money(s.value, data.summary.currency)}</span>
              </>
            ),
            foot: s.count > data.cards.filter((c) => c.stage.id === s.id).length && (
              <Link className="small" to={listOf(s.id)}>
                All {s.count} in {s.name}
              </Link>
            ),
          }))}
          cards={data.cards}
          laneOf={(card) => card.stage.id}
          targets={(card) => (card.canEdit ? stages.filter((s) => s.id !== card.stage.id).map((s) => s.id) : [])}
          onMove={request}
          busy={busy}
        >
          {(card) => (
            <>
              <div className="board-card-top">
                <Link to={`/crm/deals/${card.number}`}>{card.number}</Link>
                {card.value !== null && <strong>{money(card.value, card.currency)}</strong>}
              </div>
              <p className="board-card-title">{card.title}</p>
              <div className="board-card-meta">
                {card.company && <span>{card.company.name}</span>}
                {isStaff(user) && <span>{card.owner?.name ?? 'No owner'}</span>}
                {card.stage.kind === 'open' && card.expectedClose && (
                  <span>
                    Closes <CloseDate deal={card} />
                  </span>
                )}
              </div>
            </>
          )}
        </Board>
      )}

      <dialog ref={dialog} className="builder" aria-labelledby="lost-title" onClose={() => setPending(null)}>
        {pending && (
          <form
            onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault()
              void move(pending.card, pending.to, String(new FormData(e.currentTarget).get('reason') ?? ''))
            }}
          >
            <h2 id="lost-title">
              Move {pending.card.number} to {stageOf(pending.to).name}
            </h2>
            <label>
              Why was it lost?
              <textarea name="reason" rows={4} required maxLength={2000} autoFocus />
            </label>
            <div className="builder-actions">
              <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <button type="submit" disabled={busy}>
                Move to {stageOf(pending.to).name}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  )
}
