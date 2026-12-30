import { useParams } from 'react-router'
import { Link } from '../../nav/Link'
import { formatDate } from '../../api'

import { monthText } from '../../attendance'
import { formatDay } from '../../hr'
import { useLoad } from '../../leave'
import { Lines, money, type Slip } from '../../pay'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading } from '../../RecordParts'

/** The payslips someone has had from here. Ones a provider made are under My details. */
export default function Payslips() {
  const { data, error } = useLoad<{ id: string; month: string; net: number }[]>('/hr/payslips/mine')
  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/hr', label: 'HR home' }} title="My payslips" related={[{ to: '/hr/me', label: 'My details' }]} />
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data &&
        (data.length ? (
          <ul className="link-list">
            {data.map((p) => (
              <li key={p.id}>
                <Link to={`/hr/payslips/${p.id}`}>{monthText(p.month)}</Link>
                <span className="link-title muted">{money(p.net)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">None yet. If your payslips come from a payroll provider, they’re among the documents under My details.</p>
        ))}
    </section>
  )
}

/** One payslip, made to be printed. */
export function PayslipPage() {
  const { id } = useParams()
  const { data, error } = useLoad<Slip & { month: string; state: 'draft' | 'finished'; finishedAt: string | null; joinedOn: string | null }>(`/hr/payslips/${id}`)
  if (error) return <p className="empty">{error}</p>
  if (!data) return <Loading />
  const facts: [string, string | number | null][] = [
    ['Employee', data.number],
    ['Job title', data.jobTitle],
    ['Department', data.department],
    ['Joined', formatDay(data.joinedOn)],
    ['Days paid', `${data.daysPaid} of ${data.daysInMonth}`],
    ['Unpaid leave', data.unpaidLeave || null],
  ]
  return (
    <section className="narrow-wide payslip">
      <RecordHeader
        back={{ to: '/hr/payslips', label: 'My payslips' }}
        title={`Payslip, ${monthText(data.month)}`}
        meta={data.state === 'draft' ? 'A draft: only HR sees it' : data.finishedAt && `Made on ${formatDate(data.finishedAt)}`}
        actions={
          <button type="button" className="secondary" onClick={() => window.print()}>
            Print or save as PDF
          </button>
        }
      />
      <h2>{data.name}</h2>
      <dl className="facts plan-facts">
        {facts.map(
          ([label, value]) =>
            value !== null &&
            value !== '' && (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      <Lines title="Earnings" lines={data.earnings} total={['Gross pay', data.gross]} />
      <Lines title="Deductions" lines={data.deductions} total={['Taken off', data.gross - data.net]} />
      <p className="net-pay">
        Net pay <strong>{money(data.net)}</strong>
      </p>
      <Lines title="Your employer pays as well" lines={data.employer} />
    </section>
  )
}
