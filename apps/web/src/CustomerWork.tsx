import { useEffect, useState } from 'react'
import { documentPath, DocumentState, exactMoney, KINDS, type DocumentKind, type DocumentListItem } from './salesDocuments'
import { Link } from './nav/Link'
import { api, can, isStaff, STATUS_LABEL, type Page, type TicketListItem, type User } from './api'
import { AssetState, type AssetListItem } from './assets'
import { DealStageName, money, type Deal } from './deals'
import { dayKey, duration } from './time'

/** How many of each show before the reader is sent to the list. */
const SHOWN = 10
const OPEN = 'new,pending_approval,assigned,in_progress,on_hold'

/** Loads when `path` changes; null until then, or when it can't be read. */
function useLoaded<T>(path: string | null): T | null {
  const [loaded, setLoaded] = useState<{ path: string; value: T } | null>(null)
  useEffect(() => {
    if (!path) return
    let current = true
    api<T>(path)
      .then((value) => current && setLoaded({ path, value }))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [path])
  return loaded?.path === path ? loaded.value : null
}

/** A customer's tickets, or one contact's, newest first. */
export function CustomerTickets({ query, raise }: { query: { company: string } | { contact: string }; raise?: string }) {
  const q = new URLSearchParams(query).toString()
  const all = useLoaded<Page<TicketListItem>>(`/tickets?${q}&pageSize=${SHOWN}`)
  const open = useLoaded<Page<TicketListItem>>(`/tickets?${q}&status=${OPEN}&pageSize=1`)
  if (!all) return null
  return (
    <section className="related-list" aria-labelledby="customer-tickets-title">
      <div className="related-list-head">
        <h2 id="customer-tickets-title">Tickets</h2>
        <span className="related-list-actions">
          {all.total > 0 && open && <span className="muted small">{open.total} open</span>}
          {raise && (
            <Link className="button secondary small" to={raise}>
              New incident
            </Link>
          )}
        </span>
      </div>
      {all.items.length ? (
        <ul className="link-list">
          {all.items.map((t) => (
            <li key={t.id}>
              <Link to={`/tickets/${t.number}`}>{t.number}</Link>
              <span className="link-title">{t.title}</span>
              <span className={`state ${t.status}`}>{STATUS_LABEL[t.status]}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None yet.</p>
      )}
      {all.total > all.items.length && <Link to={`/tickets?${q}&status=`}>All {all.total} tickets</Link>}
    </section>
  )
}

/** The deals with a customer that this person may see, those closing soonest first. */
export function CustomerDeals({ query, add }: { query: { company: string } | { contact: string }; add?: string }) {
  const q = new URLSearchParams(query).toString()
  const deals = useLoaded<Page<Deal>>(`/deals?${q}&sort=stage&pageSize=${SHOWN}`)
  if (!deals) return null
  return (
    <section className="related-list" aria-labelledby="customer-deals-title">
      <div className="related-list-head">
        <h2 id="customer-deals-title">Deals</h2>
        {add && (
          <Link className="button secondary small" to={add}>
            New deal
          </Link>
        )}
      </div>
      {deals.items.length ? (
        <ul className="link-list">
          {deals.items.map((d) => (
            <li key={d.id}>
              <Link to={`/crm/deals/${d.number}`}>{d.number}</Link>
              <span className="link-title">{d.title}</span>
              {d.value !== null && <span>{money(d.value, d.currency)}</span>}
              <DealStageName stage={d.stage} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None yet.</p>
      )}
      {deals.total > deals.items.length && <Link to={`/crm/deals?${q}&kind=`}>All {deals.total} deals</Link>}
    </section>
  )
}

/** The quotes and invoices for a company or a deal that this person may see, the newest first. */
export function CustomerDocuments({ me, query }: { me: User; query: { company: string } | { deal: string } }) {
  return (['quote', 'invoice'] as const).map((kind) => can(me, KINDS[kind].path, 'read') && <DocumentsOf key={kind} me={me} kind={kind} query={query} />)
}

function DocumentsOf({ me, kind, query }: { me: User; kind: DocumentKind; query: { company: string } | { deal: string } }) {
  const { path, one, many, title } = KINDS[kind]
  const q = new URLSearchParams(query).toString()
  const found = useLoaded<Page<DocumentListItem>>(`/billing/${path}?${q}&pageSize=${SHOWN}`)
  if (!found) return null
  return (
    <section className="related-list" aria-labelledby={`customer-${path}-title`}>
      <div className="related-list-head">
        <h2 id={`customer-${path}-title`}>{title}</h2>
        {can(me, path, 'create') && (
          <Link className="button secondary small" to={`/crm/${path}/new?${q}`}>
            New {one}
          </Link>
        )}
      </div>
      {found.items.length ? (
        <ul className="link-list">
          {found.items.map((d) => (
            <li key={d.id}>
              <Link to={documentPath(kind, d)}>{d.number ?? 'Not issued'}</Link>
              <span className="link-title">{d.title}</span>
              <span>{exactMoney(d.total, d.currency)}</span>
              <DocumentState kind={kind} status={d.status} late={d.late} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None yet.</p>
      )}
      {found.total > found.items.length && (
        <Link to={`/crm/${path}?${q}&status=`}>
          All {found.total} {many}
        </Link>
      )}
    </section>
  )
}

function CustomerAssets({ company }: { company: string }) {
  const assets = useLoaded<Page<AssetListItem>>(`/assets?company=${company}&pageSize=${SHOWN}`)
  if (!assets) return null
  return (
    <section className="related-list" aria-labelledby="customer-assets-title">
      <div className="related-list-head">
        <h2 id="customer-assets-title">Assets</h2>
      </div>
      {assets.items.length ? (
        <ul className="link-list">
          {assets.items.map((a) => (
            <li key={a.id}>
              <Link to={`/assets/${a.tag}`}>{a.tag}</Link>
              <span className="link-title">{a.name}</span>
              <AssetState status={a.status} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None yet. Choose this company on an asset to list it here.</p>
      )}
      {assets.total > assets.items.length && <Link to={`/assets?company=${company}&status=`}>All {assets.total} assets</Link>}
    </section>
  )
}

const MONTHS = [
  { label: 'This month', back: 0 },
  { label: 'Last month', back: 1 },
]
/** The first and last day of a month, `back` months ago; no days at all for all time. */
function monthRange(back: number | null) {
  if (back === null) return { from: '', to: '' }
  const now = new Date()
  return { from: dayKey(new Date(now.getFullYear(), now.getMonth() - back, 1)), to: dayKey(new Date(now.getFullYear(), now.getMonth() - back + 1, 0)) }
}

function CustomerTime({ company }: { company: string }) {
  const [back, setBack] = useState<number | null>(0)
  const range = monthRange(back)
  const q = new URLSearchParams({ company, by: 'ticket', ...(range.from && range) }).toString()
  const report = useLoaded<{ total: { minutes: number; billable: number }; everyone: boolean }>(`/time/report?${q}`)
  return (
    <section className="related-list" aria-labelledby="customer-time-title">
      <div className="related-list-head">
        <h2 id="customer-time-title">Time</h2>
        <span className="related-list-actions">
          <select aria-label="Period" value={back ?? ''} onChange={(e) => setBack(e.target.value === '' ? null : Number(e.target.value))}>
            {MONTHS.map((m) => (
              <option key={m.back} value={m.back}>
                {m.label}
              </option>
            ))}
            <option value="">All time</option>
          </select>
        </span>
      </div>
      {report && (
        <>
          <dl className="facts plan-facts">
            <div>
              <dt>Billable</dt>
              <dd>{duration(report.total.billable)}</dd>
            </div>
            <div>
              <dt>Logged in all</dt>
              <dd>{duration(report.total.minutes)}</dd>
            </div>
          </dl>
          {!report.everyone && <p className="muted small">Your own time, and that of groups you manage.</p>}
          <Link to={`/time?${new URLSearchParams({ company, by: 'ticket', ...range })}`}>Time by ticket</Link>
        </>
      )}
    </section>
  )
}

/** What's going on with a company: deals with it, its tickets, its assets and the time spent. */
export function CompanyWork({ me, company }: { me: User; company: string }) {
  return (
    <>
      {can(me, 'deals', 'read') && <CustomerDeals query={{ company }} add={can(me, 'deals', 'create') ? `/crm/deals/new?company=${company}` : undefined} />}
      <CustomerDocuments me={me} query={{ company }} />
      {(can(me, 'incidents', 'read') || can(me, 'requests', 'read')) && <CustomerTickets query={{ company }} raise={can(me, 'incidents', 'create') ? `/incidents/new?company=${company}` : undefined} />}
      {can(me, 'assets', 'read') && <CustomerAssets company={company} />}
      {isStaff(me) && <CustomerTime company={company} />}
    </>
  )
}
