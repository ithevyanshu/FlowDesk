import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, can, type User } from '../api'
import { ExportButton } from '../ExportButton'
import { RecordHeader } from '../Record'
import { dayKey, duration } from '../time'
import { ErrorLine, Loading } from '../RecordParts'
import { ListTable } from '../ListTable'

const VIEWS = [
  { by: 'group', tab: 'By group', heading: 'Assignment group', none: 'No group' },
  { by: 'agent', tab: 'By agent', heading: 'Agent', none: '' },
  { by: 'category', tab: 'By category', heading: 'Category', none: 'No category' },
  { by: 'ticket', tab: 'By ticket', heading: 'Ticket', none: '' },
  { by: 'company', tab: 'By company', heading: 'Company', none: 'No company' },
] as const

interface ReportRow {
  id: string | null
  label: string | null
  title: string | null
  minutes: number
  billable: number
  entries: number
  tickets: number
}
interface Report {
  rows: ReportRow[]
  total: { minutes: number; billable: number; entries: number }
  /** Managers and admins see everyone's time; agents their own and their groups'. */
  everyone: boolean
}

/** Where the desk's time went between two days. */
export default function TimeReportPage({ me }: { me: User }) {
  const [params, setParams] = useSearchParams()
  const [today] = useState(() => new Date())
  const views = VIEWS.filter((v) => v.by !== 'company' || can(me, 'companies', 'read'))
  const view = views.find((v) => v.by === params.get('by')) ?? views[0]
  const from = params.get('from') ?? dayKey(new Date(today.getFullYear(), today.getMonth(), 1))
  const to = params.get('to') ?? dayKey(today)
  const company = params.get('company') ?? ''
  const query = new URLSearchParams({ by: view.by, from, to, ...(company && { company }) }).toString()
  const [loaded, setLoaded] = useState<{ query: string; report: Report } | null>(null)
  const [error, setError] = useState('')
  const backwards = !!from && !!to && from > to

  useEffect(() => {
    if (backwards) return
    let current = true
    const q = new URLSearchParams(query)
    for (const [k, v] of [...q]) if (!v) q.delete(k)
    api<Report>(`/time/report?${q}`)
      .then((report) => current && (setError(''), setLoaded({ query, report })))
      .catch(() => current && setError('Could not load the report. Try again.'))
    return () => {
      current = false
    }
  }, [query, backwards])

  const report = loaded?.query === query && !backwards ? loaded.report : null
  const set = (patch: Record<string, string>) => setParams({ by: view.by, from, to, ...(company && { company }), ...patch }, { replace: true })
  const most = report?.rows[0]?.minutes ?? 0

  return (
    <section>
      <RecordHeader
        title="Time report"
        meta={report && !report.everyone ? 'Your own time, and that of groups you manage' : undefined}
        actions={
          <>
            <ExportButton table="time" query={new URLSearchParams(query)} />
          </>
        }
      />
      <div className="tabs" role="tablist" aria-label="Totals">
        {views.map((v) => (
          <button key={v.by} type="button" role="tab" aria-selected={v === view} className={v === view ? 'tab active' : 'tab'} onClick={() => set({ by: v.by })}>
            {v.tab}
          </button>
        ))}
      </div>
      {company && (
        <p className="filter-note">
          Showing one company’s tickets.{' '}
          <button type="button" className="link" onClick={() => setParams({ by: view.by, from, to }, { replace: true })}>
            Show every company’s
          </button>
        </p>
      )}
      <div className="filters time-range">
        <label>
          From
          <input type="date" value={from} onChange={(e) => set({ from: e.target.value })} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(e) => set({ to: e.target.value })} />
        </label>
      </div>
      {backwards && <ErrorLine>The first day is after the last one.</ErrorLine>}
      <ErrorLine>{error}</ErrorLine>
      {!report && !error && !backwards && <Loading />}
      {report && (
        <ListTable
          key={view.by}
          list={view.by === 'ticket' ? 'time-report-tickets' : 'time-report'}
          columns={[
            {
              key: 'name',
              label: view.heading,
              text: (r) => (view.by === 'ticket' && r.label ? `${r.label} ${r.title ?? ''}` : (r.label ?? view.none)),
              render: (r) => (
                <>
                  {view.by === 'ticket' && r.label ? (
                    <>
                      <Link to={`/tickets/${r.label}`}>{r.label}</Link> {r.title}
                    </>
                  ) : (
                    (r.label ?? view.none)
                  )}
                  <span className="share" style={{ width: `${(100 * r.minutes) / most}%` }} aria-hidden="true" />
                </>
              ),
            },
            { key: 'time', label: 'Time', className: 'qty', render: (r) => duration(r.minutes), sortValue: (r) => r.minutes },
            { key: 'billable', label: 'Billable', className: 'qty', render: (r) => (r.billable ? duration(r.billable) : ''), sortValue: (r) => r.billable },
            ...(view.by === 'ticket' ? [] : [{ key: 'tickets', label: 'Tickets', className: 'qty', render: (r: ReportRow) => r.tickets, sortValue: (r: ReportRow) => r.tickets }]),
            { key: 'entries', label: 'Entries', className: 'qty', render: (r) => r.entries, sortValue: (r) => r.entries },
          ]}
          rows={report.rows}
          rowKey={(r) => r.id ?? 'none'}
          totals={{ name: 'Total', time: duration(report.total.minutes), billable: duration(report.total.billable), entries: report.total.entries }}
          empty="No time logged between these days. Log it on a ticket or subtask."
        />
      )}
    </section>
  )
}
