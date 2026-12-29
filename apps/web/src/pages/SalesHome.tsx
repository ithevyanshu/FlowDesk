import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, can, type Page, type User } from '../api'
import type { CustomerActivity } from '../activities'
import { FollowUpsPanel, ForecastPanel, QuietPanel, WinRatePanel, type SalesFigures } from '../SalesFigures'
import { CloseDate, DealStageName, money, type Deal, type DealSummary } from '../deals'
import { RecordHeader } from '../Record'
import { dayKey } from '../time'

/** How many of the deals closing next the page lists. */
const SHOWN = 8

/** Home for sales people: their open deals, what they add up to, and which need attention first. */
export default function SalesHome({ user }: { user: User }) {
  const [data, setData] = useState<{ summary: DealSummary; next: Page<Deal>; late: number; figures: SalesFigures; todo: Page<CustomerActivity> } | null>(null)
  const [error, setError] = useState('')
  const today = dayKey(new Date())
  const lateList = `/deals?${new URLSearchParams({ kind: 'open', closeBefore: today })}`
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
        title="Your deals"
        actions={
          can(user, 'deals', 'create') && (
            <Link className="button" to="/deals/new">
              New deal
            </Link>
          )
        }
        related={[
          { to: '/pipeline', label: 'Pipeline' },
          { to: '/follow-ups', label: 'Follow-ups' },
          ...(can(user, 'companies', 'read') ? [{ to: '/companies', label: 'Companies' }] : []),
          ...(can(user, 'contacts', 'read') ? [{ to: '/contacts', label: 'Contacts' }] : []),
        ]}
      />
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <>
          <div className="stat-row">
            <Link to="/deals" className="stat">
              <span className="stat-label">Open deals</span>
              <span className="stat-value">{count}</span>
            </Link>
            <Link to="/pipeline" className="stat">
              <span className="stat-label">Worth</span>
              <span className="stat-value">{money(open.reduce((n, s) => n + Number(s.value), 0), data.summary.currency)}</span>
            </Link>
            <Link to={lateList} className="stat">
              <span className="stat-label">Past their close date</span>
              <span className="stat-value">{data.late}</span>
            </Link>
          </div>
          <div className="sales-panels">
            <FollowUpsPanel title="Your follow-ups" page={data.todo} everyone={false} empty="Nothing to do right now" />
            <ForecastPanel title="Your forecast this quarter" figures={data.figures} />
            <WinRatePanel title="Your win rate" figures={data.figures} />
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
                    <Link to={`/deals/${d.number}`}>{d.number}</Link>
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
                No open deals. {can(user, 'deals', 'create') && <Link to="/deals/new">Add the first one</Link>}
              </p>
            )}
            {data.next.total > data.next.items.length && <Link to="/deals">All {data.next.total} open deals</Link>}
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
                        <Link to={`/deals?kind=&stage=${s.id}`}>{s.name}</Link>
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
