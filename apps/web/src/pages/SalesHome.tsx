import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, can, isSales, type Page, type User } from '../api'
import type { CustomerActivity } from '../activities'
import { FollowUpsPanel, ForecastPanel, QuietPanel, WinRatePanel, type SalesFigures } from '../SalesFigures'
import { CloseDate, DealStageName, money, type Deal, type DealSummary } from '../deals'
import { RecordHeader } from '../Record'
import { dayKey } from '../time'

/** How many of the deals closing next the page lists. */
const SHOWN = 8

/** The CRM workspace's home. Without deals to see: what customers asked, and what's to do. */
export default function CrmHome({ user }: { user: User }) {
  return can(user, 'deals', 'read') ? <SalesHome user={user} /> : <CustomerHome />
}

function useTodo() {
  const [data, setData] = useState<{ todo: Page<CustomerActivity>; asked: number } | null>(null)
  useEffect(() => {
    let current = true
    Promise.all([api<Page<CustomerActivity>>('/activities?owner=me&state=open&pageSize=6'), api<Page<CustomerActivity>>('/activities?asked=true&state=open&pageSize=1')])
      .then(([todo, asked]) => current && setData({ todo, asked: asked.total }))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [])
  return data
}

function AskedStat({ count }: { count: number }) {
  return (
    <Link to="/crm/requests" className="stat">
      <span className="stat-label">Customers waiting for an answer</span>
      <span className="stat-value">{count}</span>
    </Link>
  )
}

function CustomerHome() {
  const data = useTodo()
  return (
    <section className="sales-home">
      <RecordHeader title="Customers" />
      {data && (
        <>
          <div className="stat-row">
            <AskedStat count={data.asked} />
          </div>
          <div className="sales-panels">
            <FollowUpsPanel title="Your follow-ups" page={data.todo} everyone={false} empty="Nothing to do right now" />
          </div>
        </>
      )}
    </section>
  )
}

/** The open deals they see, what they add up to, and which need attention first. */
function SalesHome({ user }: { user: User }) {
  const [data, setData] = useState<{ summary: DealSummary; next: Page<Deal>; late: number; figures: SalesFigures; todo: Page<CustomerActivity> } | null>(null)
  const [error, setError] = useState('')
  const today = dayKey(new Date())
  // Sales people see their own deals; staff see everyone's.
  const own = isSales(user)
  const asked = useTodo()?.asked
  const lateList = `/crm/deals?${new URLSearchParams({ kind: 'open', closeBefore: today })}`
  useEffect(() => {
    let current = true
    Promise.all([api<DealSummary>('/deals/summary?kind=open'), api<Page<Deal>>(`/deals?kind=open&sort=close&pageSize=${SHOWN}`), api<Page<Deal>>(`/deals?kind=open&closeBefore=${today}&pageSize=1`), api<SalesFigures>('/deals/figures'), api<Page<CustomerActivity>>('/activities?owner=me&state=open&pageSize=6')])
      .then(([summary, next, late, figures, todo]) => current && setData({ summary, next, late: late.total, figures, todo }))
      .catch(() => current && setError('Could not load your deals. Reload the page to try again.'))
    return () => {
      current = false
    }
  }, [today])
  const open = data?.summary.stages.filter((s) => s.kind === 'open') ?? []
  const count = open.reduce((n, s) => n + s.count, 0)
  return (
    <section className="sales-home">
      <RecordHeader
        title={own ? 'Your deals' : 'Deals'}
        actions={
          can(user, 'deals', 'create') && (
            <Link className="button" to="/crm/deals/new">
              New deal
            </Link>
          )
        }
      />
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <>
          <div className="stat-row">
            <Link to="/crm/deals" className="stat">
              <span className="stat-label">Open deals</span>
              <span className="stat-value">{count}</span>
            </Link>
            <Link to="/crm/pipeline" className="stat">
              <span className="stat-label">Worth</span>
              <span className="stat-value">{money(open.reduce((n, s) => n + Number(s.value), 0), data.summary.currency)}</span>
            </Link>
            <Link to={lateList} className="stat">
              <span className="stat-label">Past their close date</span>
              <span className="stat-value">{data.late}</span>
            </Link>
            {!!asked && <AskedStat count={asked} />}
          </div>
          <div className="sales-panels">
            <FollowUpsPanel title="Your follow-ups" page={data.todo} everyone={false} empty="Nothing to do right now" />
            <ForecastPanel title={own ? 'Your forecast this quarter' : 'Forecast this quarter'} figures={data.figures} />
            <WinRatePanel title={own ? 'Your win rate' : 'Win rate'} figures={data.figures} />
          </div>
          {data.figures.quiet.total > 0 && (
            <div className="sales-panels">
              <QuietPanel title="Gone quiet" figures={data.figures} />
            </div>
          )}
          <section className="related-list" aria-labelledby="next-title">
            <div className="related-list-head">
              <h2 id="next-title">Closing next</h2>
            </div>
            {data.next.items.length ? (
              <ul className="link-list">
                {data.next.items.map((d) => (
                  <li key={d.id}>
                    <Link to={`/crm/deals/${d.number}`}>{d.number}</Link>
                    <span className="link-title">
                      {d.title}
                      {d.company && <span className="muted"> for {d.company.name}</span>}
                    </span>
                    {d.value !== null && <span>{money(d.value, d.currency)}</span>}
                    <DealStageName stage={d.stage} />
                    <CloseDate deal={d} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">
                No open deals. {can(user, 'deals', 'create') && <Link to="/crm/deals/new">Add the first one</Link>}
              </p>
            )}
            {data.next.total > data.next.items.length && <Link to="/crm/deals">All {data.next.total} open deals</Link>}
          </section>
          {count > 0 && (
            <section className="related-list" aria-labelledby="stages-title">
              <div className="related-list-head">
                <h2 id="stages-title">By stage</h2>
              </div>
              <table className="limits-table">
                <thead>
                  <tr>
                    <th scope="col">Stage</th>
                    <th scope="col">Deals</th>
                    <th scope="col">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {open.map((s) => (
                    <tr key={s.id}>
                      <th scope="row">
                        <Link to={`/crm/deals?kind=&stage=${s.id}`}>{s.name}</Link>
                      </th>
                      <td>{s.count}</td>
                      <td>{money(s.value, data.summary.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </section>
  )
}
