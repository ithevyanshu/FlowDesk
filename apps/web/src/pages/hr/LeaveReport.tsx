import { useState } from 'react'
import { Link } from '../../nav/Link'
import { formatDay } from '../../hr'
import { useLoad } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading } from '../../RecordParts'
import { ListTable, type Column } from '../../ListTable'

interface Report {
  from: string
  to: string
  rows: { number: string; name: string; type: string; paid: boolean; brought: number; credited: number; used: number; balance: number | null }[]
}

const COLUMNS: Column<Report['rows'][number]>[] = [
  {
    key: 'name',
    label: 'Name',
    sortValue: (r) => r.name,
    render: (r) => (
      <>
        <Link to={`/hr/people/${r.number}`}>{r.name}</Link>
        <span className="meta">{r.number}</span>
      </>
    ),
  },
  { key: 'type', label: 'Type', render: (r) => r.type },
  { key: 'paid', label: 'Paid', render: (r) => (r.paid ? 'Yes' : 'No'), default: false },
  { key: 'brought', label: 'Brought forward', className: 'qty', render: (r) => r.brought, sortValue: (r) => r.brought },
  { key: 'credited', label: 'Credited', className: 'qty', render: (r) => r.credited, sortValue: (r) => r.credited },
  { key: 'used', label: 'Taken', className: 'qty', render: (r) => r.used, sortValue: (r) => r.used },
  { key: 'balance', label: 'Left', className: 'qty', render: (r) => r.balance ?? <span className="muted">No limit</span>, sortValue: (r) => r.balance },
]

/** What everyone was given, took and has left in a leave year. HR only. */
export default function LeaveReport() {
  const [year, setYear] = useState<number | null>(null)
  const { data, error } = useLoad<Report>(`/hr/leave/report${year ? `?year=${year}` : ''}`)
  const shown = data && Number(data.from.slice(0, 4))
  return (
    <section>
      <RecordHeader
        back={{ to: '/hr/leave/team', label: 'Leave requests' }}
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
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data && (
        <ListTable list="leave-report" columns={COLUMNS} rows={data.rows} rowKey={(r) => `${r.number}:${r.type}`} empty="No leave was credited or taken in this year" />
      )}
    </section>
  )
}
