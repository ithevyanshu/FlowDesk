import { Link } from './nav/Link'
import type { RuleTable } from './notificationRules'
import { sayCell, type ReportResult } from './savedReports'

const PLACE: Record<RuleTable, string> = { incidents: 'tickets', requests: 'tickets', subtasks: 'subtasks', problems: 'problems', changes: 'changes', assets: 'assets', companies: 'companies', contacts: 'contacts', deals: 'deals' }

/** What a report shows: rows of records, or a line for each group with a bar. */
export function ReportView({ table, result }: { table: RuleTable; result: ReportResult }) {
  if (!result.total) return <p className="muted">No records meet the conditions.</p>
  if (result.kind === 'summary') {
    const max = Math.max(1, ...result.rows.map((r) => Math.abs(r.value)))
    const counted = result.measure === 'Records'
    return (
      <div className="table-scroll">
        <table className="report-table report-summary">
          <thead>
            <tr>
              <th scope="col">{result.by}</th>
              <th scope="col" aria-hidden="true" />
              {!counted && (
                <th scope="col" className="number">
                  Records
                </th>
              )}
              <th scope="col" className="number">
                {result.measure}
              </th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                <td className="report-bar" aria-hidden="true">
                  <span className="bar-track">
                    <span className="bar-fill" style={{ width: `${(Math.abs(r.value) / max) * 100}%` }} />
                  </span>
                </td>
                {!counted && <td className="number">{r.count.toLocaleString('en-IN')}</td>}
                <td className="number">{r.value.toLocaleString('en-IN')}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">All</th>
              <td aria-hidden="true" />
              {!counted && <td className="number">{result.total.toLocaleString('en-IN')}</td>}
              <td className="number">{result.value.toLocaleString('en-IN')}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    )
  }
  return (
    <>
      <div className="table-scroll">
        <table className="report-table">
          <thead>
            <tr>
              {result.columns.map((c) => (
                <th key={c.key} scope="col" className={c.kind === 'number' ? 'number' : undefined}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, n) => (
              <tr key={`${row.ref}-${n}`}>
                {row.cells.map((cell, i) => {
                  const c = result.columns[i]
                  const text = sayCell(cell, c.kind)
                  return (
                    <td key={c.key} className={c.kind === 'number' ? 'number' : undefined}>
                      {i === 0 ? <Link to={`/${PLACE[table]}/${encodeURIComponent(row.ref)}`}>{text || row.ref}</Link> : text}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        {result.rows.length < result.total ? `The first ${result.rows.length.toLocaleString('en-IN')} of ${result.total.toLocaleString('en-IN')} records` : `${result.total.toLocaleString('en-IN')} ${result.total === 1 ? 'record' : 'records'}`}
      </p>
    </>
  )
}
