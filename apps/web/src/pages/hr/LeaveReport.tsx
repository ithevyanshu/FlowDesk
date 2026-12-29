import { useState } from 'react'
import { Link } from 'react-router'
import { formatDay } from '../../hr'
import { useLoad } from '../../leave'
import { RecordHeader } from '../../Record'

interface Report {
  from: string
  to: string
  rows: { number: string; name: string; type: string; paid: boolean; brought: number; credited: number; used: number; balance: number | null }[]
}

/** What everyone was given, took and has left in a leave year. HR only. */
export default function LeaveReport() {
  const [year, setYear] = useState<number | null>(null)
  const { data, error } = useLoad<Report>(`/hr/leave/report${year ? `?year=${year}` : ''}`)
  const shown = data && Number(data.from.slice(0, 4))
  return (
    <section>
      <RecordHeader
        back={{ to: '/people/leave/team', label: 'Leave requests' }}
        title="Leave report"
        meta={data && `${formatDay(data.from)} to ${formatDay(data.to)}`}
        actions={
          shown && (
            <>
              <button type="button" className="secondary" onClick={() => setYear(shown - 1)}>
                Previous year
              </button>
              <button type="button" className="secondary" onClick={() => setYear(shown + 1)}>
                Next year
              </button>
              <a className="button" href={`/api/hr/leave/report?format=csv&year=${shown}`}>
                Download CSV
              </a>
            </>
          )
        }
      />
      {error && <p className="error">{error}</p>}
      {data && !data.rows.length && <p className="empty">No leave was credited or taken in this year.</p>}
      {!!data?.rows.length && (
        <div className="table-scroll">
          <table className="tickets people-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Type</th>
                <th className="qty">Brought forward</th>
                <th className="qty">Credited</th>
                <th className="qty">Taken</th>
                <th className="qty">Left</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={`${r.number}:${r.type}`}>
                  <td>
                    <Link to={`/people/${r.number}`}>{r.name}</Link>
                    <span className="meta">{r.number}</span>
                  </td>
                  <td>{r.type}</td>
                  <td className="qty">{r.brought}</td>
                  <td className="qty">{r.credited}</td>
                  <td className="qty">{r.used}</td>
                  <td className="qty">{r.balance ?? <span className="muted">No limit</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
