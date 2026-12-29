// How deals are going: panels for the dashboard and the sales home page.
import type { ReactNode } from 'react'
import { Link } from './nav/Link'
import { type Page } from './api'
import { isOverdue, type CustomerActivity } from './activities'
import { dayText, money, type DealStage } from './deals'
import { dayKey } from './time'

interface Sum {
  count: number
  value: string
}
export interface SalesFigures {
  currency: string
  /** Every deal is counted, not only this person's. */
  everyone: boolean
  /** First and last day, YYYY-MM-DD. */
  quarter: { from: string; to: string }
  pipeline: Sum & { stages: (DealStage & Sum)[] }
  /** `total` is what was won plus `weighted`: open deals due by the quarter's end at value times chance. */
  forecast: { total: string; won: Sum; open: Sum & { weighted: string }; undated: number }
  winRate: { days: number; won: number; lost: number; percent: number | null }
  quiet: { days: number; total: number; items: { id: string; number: string; title: string; value: string | null; owner: string | null; lastTouch: string }[] }
}

const deals = (n: number) => `${n} ${n === 1 ? 'deal' : 'deals'}`
const dayAfter = (key: string) => {
  const [y, m, d] = key.split('-').map(Number)
  return dayKey(new Date(y, m - 1, d + 1))
}
const daysSince = (key: string) => {
  const [y, m, d] = key.split('-').map(Number)
  const now = new Date()
  return Math.max(0, Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(y, m - 1, d).getTime()) / 86_400_000))
}

function Panel({ title, more, children }: { title: string; more?: ReactNode; children: ReactNode }) {
  return (
    <article className="panel sales-panel">
      <div className="panel-head">
        <h2>{title}</h2>
        {more}
      </div>
      {children}
    </article>
  )
}

export function ForecastPanel({ title, figures: { forecast: f, currency, quarter } }: { title: string; figures: SalesFigures }) {
  return (
    <Panel title={title}>
      <p className="sales-figure">{money(f.total, currency)}</p>
      <p className="muted small">By {dayText(quarter.to)}</p>
      <table className="limits-table">
        <tbody>
          <tr>
            <th scope="row">Won so far, {deals(f.won.count)}</th>
            <td>{money(f.won.value, currency)}</td>
          </tr>
          <tr>
            <th scope="row">
              <Link to={`/crm/deals?${new URLSearchParams({ kind: 'open', closeBefore: dayAfter(quarter.to) })}`}>Open and due by then, {deals(f.open.count)}</Link>
            </th>
            <td>{money(f.open.weighted, currency)}</td>
          </tr>
        </tbody>
      </table>
      <p className="muted small">
        Open deals count at their value times their stage’s chance of winning; in full they’re {money(f.open.value, currency)}.
        {f.undated > 0 && ` ${deals(f.undated)} without a close date ${f.undated === 1 ? 'isn’t' : 'aren’t'} counted.`}
      </p>
    </Panel>
  )
}

/** One series, so one hue; every bar carries its amount. */
export function PipelinePanel({ title, figures: { pipeline, currency } }: { title: string; figures: SalesFigures }) {
  const max = Math.max(1, ...pipeline.stages.map((s) => Number(s.value)))
  return (
    <Panel title={title} more={<Link to="/crm/pipeline">Open the board</Link>}>
      <p className="sales-figure">{money(pipeline.value, currency)}</p>
      <p className="muted small">In {deals(pipeline.count)} still open</p>
      <ul className="bar-list">
        {pipeline.stages.map((s) => (
          <li key={s.id}>
            <Link to={`/crm/deals?${new URLSearchParams({ kind: '', stage: s.id })}`} className="bar-row" title={`${s.name}: ${deals(s.count)}, ${money(s.value, currency)}`}>
              <span className="bar-label">
                {s.name} <span className="muted">({s.count})</span>
              </span>
              <span className="bar-value">{money(s.value, currency)}</span>
              <span className="bar-track">
                <span className="bar-fill" style={{ width: `${(Number(s.value) / max) * 100}%` }} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

export function WinRatePanel({ title, figures: { winRate: w } }: { title: string; figures: SalesFigures }) {
  return (
    <Panel title={title}>
      <p className="sales-figure">{w.percent === null ? 'None yet' : `${w.percent}%`}</p>
      {w.percent === null ? (
        <p className="muted small">No deals were won or lost in the last {w.days} days.</p>
      ) : (
        <>
          <span className="sla-row-meter" aria-hidden="true">
            {w.won > 0 && <span className="met" style={{ flexGrow: w.won }} />}
            {w.lost > 0 && <span className="rest" style={{ flexGrow: w.lost }} />}
          </span>
          <p className="muted small">
            <Link to="/crm/deals?kind=won">{w.won} won</Link> and <Link to="/crm/deals?kind=lost">{w.lost} lost</Link> in the last {w.days} days
          </p>
        </>
      )}
    </Panel>
  )
}

export function QuietPanel({ title, figures: { quiet, currency, everyone } }: { title: string; figures: SalesFigures }) {
  return (
    <Panel title={title} more={quiet.total > 0 && <Link to="/crm/deals?kind=open&quiet=true">See all {quiet.total}</Link>}>
      <p className="muted small sales-panel-note">Open, with nothing done or changed for more than {quiet.days} days.</p>
      {quiet.items.length > 0 ? (
        <ul className="recent">
          {quiet.items.map((d) => (
            <li key={d.id}>
              <Link to={`/crm/deals/${d.number}`} className="recent-row">
                <span className="num">{d.number}</span>
                <span className="recent-title">
                  {d.title}
                  {everyone && <span className="muted"> {d.owner ?? 'Nobody’s'}</span>}
                </span>
                <span>{d.value !== null && money(d.value, currency)}</span>
                <span className="when">{daysSince(d.lastTouch)} days</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No deal has gone quiet</p>
      )}
    </Panel>
  )
}

export function FollowUpsPanel({ title, page, everyone, empty }: { title: string; page: Page<CustomerActivity>; everyone: boolean; empty: string }) {
  return (
    <Panel title={title} more={<Link to={everyone ? '/crm/follow-ups?owner=all' : '/crm/follow-ups'}>{page.total > page.items.length ? `See all ${page.total}` : 'See all'}</Link>}>
      {page.items.length > 0 ? (
        <ul className="recent">
          {page.items.map((a) => (
            <li key={a.id}>
              <Link to={a.deal ? `/crm/deals/${a.deal.number}` : a.company ? `/crm/companies/${a.company.number}` : `/crm/contacts/${a.contact?.id}`} className="recent-row follow-up-row">
                <span className="recent-title">
                  {a.title}
                  <span className="muted"> {everyone ? (a.owner?.name ?? 'Nobody’s') : (a.deal?.title ?? a.company?.name ?? a.contact?.name)}</span>
                </span>
                <span className={isOverdue(a) ? 'sla-due breached' : 'muted'}>{a.dueDate ? dayText(a.dueDate) : 'No date'}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{empty}</p>
      )}
    </Panel>
  )
}
