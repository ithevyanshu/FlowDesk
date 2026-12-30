import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { useGo } from '../../nav/addresses'
import { Link } from '../../nav/Link'
import { api, formatDate } from '../../api'
import { monthText } from '../../attendance'

import { EmployeePicker, readEmployee } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { money, type PayLine, type Slip } from '../../pay'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'
import { ListTable, type Column } from '../../ListTable'

interface RunRow {
  id: string
  month: string
  state: 'draft' | 'finished'
  finishedAt: string | null
  finishedBy: string | null
  people: number
}
interface Run extends RunRow {
  calculatedAt: string | null
  slips: Slip[]
  extras: (PayLine & { id: string; kind: 'earning' | 'deduction'; taxable: boolean; employee: { number: string; name: string } })[]
  withoutPay: { number: string; name: string }[]
  totals: { gross: number; net: number; tax: number; employer: number }
}

const RUNS: Column<RunRow>[] = [
  { key: 'month', label: 'Month', render: (r) => <Link to={`/hr/payroll/${r.id}`}>{monthText(r.month)}</Link>, sortValue: (r) => r.month },
  { key: 'people', label: 'People', className: 'qty', render: (r) => r.people, sortValue: (r) => r.people },
  { key: 'state', label: 'State', render: (r) => (r.state === 'draft' ? 'Not finished' : 'Finished') },
  { key: 'finishedBy', label: 'Finished by', render: (r) => r.finishedBy ?? '' },
  { key: 'finishedAt', label: 'Finished on', className: 'when', render: (r) => (r.finishedAt ? formatDate(r.finishedAt) : ''), sortValue: (r) => r.finishedAt },
]
const SLIPS: Column<Slip>[] = [
  {
    key: 'name',
    label: 'Person',
    sortValue: (s) => s.name,
    render: (s) => (
      <>
        <Link to={`/hr/payslips/${s.id}`}>{s.name}</Link>
        <span className="meta">{s.number}</span>
      </>
    ),
  },
  { key: 'days', label: 'Days paid', className: 'qty', render: (s) => s.daysPaid, sortValue: (s) => s.daysPaid },
  { key: 'gross', label: 'Gross pay', className: 'qty', render: (s) => money(s.gross), sortValue: (s) => s.gross },
  { key: 'off', label: 'Taken off', className: 'qty', render: (s) => money(s.gross - s.net), sortValue: (s) => s.gross - s.net },
  { key: 'tax', label: 'Income tax', className: 'qty', render: (s) => money(s.tax), sortValue: (s) => s.tax },
  { key: 'net', label: 'Net pay', className: 'qty', render: (s) => money(s.net), sortValue: (s) => s.net },
]

/** Each month's pay, newest first. HR only. */
export default function Payroll() {
  const go = useGo()
  const { data, error } = useLoad<RunRow[]>('/hr/payroll/runs')
  const { busy, error: failed, run } = useRun(() => {})
  return (
    <section>
      <RecordHeader
        back={{ to: '/hr', label: 'HR home' }}
        title="Payroll"
        related={[
          { to: '/hr/payroll/setup', label: 'Payroll setup' },
          { to: '/hr/payroll/inputs', label: 'Payroll file' },
        ]}
      />
      <p className="muted">FlowDesk works out pay from the rates you enter. It pays nobody and files nothing. Run it beside your payroll now for three months, and have an accountant check that both agree before you rely on it.</p>
      <form
        className="noteform"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault()
          const month = new FormData(e.currentTarget).get('month')
          void run(async () => void go(`/hr/payroll/${(await api<Run>('/hr/payroll/runs', { body: { month } })).id}`))
        }}
      >
        <label>
          Month to work out
          <input type="month" name="month" required defaultValue={todayText().slice(0, 7)} pattern="20\d\d-\d\d" />
        </label>
        <div className="row">
          <button type="submit" disabled={busy}>
            Start the month
          </button>
        </div>
        <ErrorLine>{failed}</ErrorLine>
      </form>
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data && <ListTable list="payroll-runs" columns={RUNS} rows={data} rowKey={(r) => r.id} empty="No months yet. Set up the parts of pay and the rates first, then each person’s pay on their page." />}
    </section>
  )
}

const REPORTS = [
  ['register', 'Everyone’s pay'],
  ['pf', 'PF'],
  ['esi', 'ESI'],
  ['professional-tax', 'Professional tax'],
  ['income-tax', 'Income tax'],
  ['bank', 'Bank transfers'],
]

/** One month: looked at, put right, then finished. */
export function PayrollRun() {
  const { id } = useParams()
  const go = useGo()
  const path = `/hr/payroll/runs/${id}`
  const { data, error, reload } = useLoad<Run>(path)
  const act = useRun(reload)
  const [finishing, setFinishing] = useState(false)
  if (error) return <p className="empty">{error}</p>
  if (!data) return <Loading />
  const draft = data.state === 'draft'
  const warned = data.slips.filter((s) => s.warnings.length)
  return (
    <section>
      <RecordHeader
        back={{ to: '/hr/payroll', label: 'Payroll' }}
        title={`Pay for ${monthText(data.month)}`}
        meta={draft ? `Not finished. Worked out ${data.calculatedAt ? formatDate(data.calculatedAt) : ''}` : `Finished by ${data.finishedBy} on ${formatDate(data.finishedAt!)}`}
        actions={
          draft && (
            <>
              <button type="button" className="secondary" disabled={act.busy} onClick={() => void act.run(() => api(`${path}/calculate`, { body: {} }))}>
                Work it out again
              </button>
              <button type="button" disabled={act.busy || !data.slips.length} onClick={() => setFinishing(true)}>
                Finish the month
              </button>
            </>
          )
        }
      />
      {finishing && draft && (
        <div className="noteform">
          <p>Finishing locks these figures for good and lets each person open their payslip. A mistake found later is put right in a coming month.</p>
          <div className="row">
            <button type="button" disabled={act.busy} onClick={() => void act.run(() => api(`${path}/finish`, { body: {} })).then(() => (setFinishing(false), reload()))}>
              Finish {monthText(data.month)}
            </button>
            <button type="button" className="secondary" onClick={() => setFinishing(false)}>
              Not yet
            </button>
          </div>
        </div>
      )}
      <ErrorLine>{act.error}</ErrorLine>
      <dl className="facts plan-facts">
        {(
          [
            ['Gross pay', data.totals.gross],
            ['Net pay', data.totals.net],
            ['Income tax', data.totals.tax],
            ['The employer’s share', data.totals.employer],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{money(value)}</dd>
          </div>
        ))}
      </dl>
      {data.withoutPay.length > 0 && (
        <p className="late">
          No pay entered, so left out:{' '}
          {data.withoutPay.map((p, i) => (
            <span key={p.number}>
              {i > 0 && ', '}
              <Link to={`/hr/people/${p.number}`}>{p.name}</Link>
            </span>
          ))}
        </p>
      )}
      {draft && warned.length > 0 && (
        <>
          <h2>To check</h2>
          <ul className="corrections">
            {warned.map((s) => (
              <li key={s.id}>
                <Link to={`/hr/people/${s.number}`}>{s.name}</Link>: {s.warnings.join('. ')}.
              </li>
            ))}
          </ul>
        </>
      )}
      <ListTable list="payroll-payslips" columns={SLIPS} rows={data.slips} rowKey={(s) => s.id} empty="Nobody has pay in this month" />
      {(draft || data.extras.length > 0) && <h2>Only this month</h2>}
      {data.extras.length > 0 && (
        <ul className="link-list">
          {data.extras.map((x) => (
            <li key={x.id}>
              <span className="link-title">
                {x.employee.name}: {x.name}, {x.kind === 'earning' ? '' : 'less '}
                {money(x.amount)}
              </span>
              {draft && (
                <button type="button" className="link" disabled={act.busy} onClick={() => void act.run(() => api(`${path}/extras/${x.id}`, { method: 'DELETE' }))}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {draft && <AddExtra key={data.extras.length} path={path} onDone={reload} />}
      <h2>Files</h2>
      <p className="muted small">Figures for returns and for the bank, as CSV{draft ? ', still a draft' : ''}. All but the first carry private details, and each person’s history says so.</p>
      <ul className="link-list">
        {REPORTS.map(([kind, label]) => (
          <li key={kind}>
            <a href={`/api${path}/reports/${kind}`} download>
              {label}
            </a>
          </li>
        ))}
      </ul>
      {draft && (
        <p>
          <button type="button" className="button danger" disabled={act.busy} onClick={() => void act.run(async () => (await api(path, { method: 'DELETE' }), void go('/hr/payroll')))}>
            Discard this month
          </button>
        </p>
      )}
    </section>
  )
}

function AddExtra({ path, onDone }: { path: string; onDone: () => void }) {
  const { busy, error, run } = useRun(onDone)
  const [kind, setKind] = useState('earning')
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(async () => api(`${path}/extras`, { body: { employee: (await readEmployee(String(form.get('employee')))) ?? '', name: form.get('name'), kind, amount: Number(form.get('amount')), taxable: kind === 'earning' && form.has('taxable') } }))
      }}
    >
      <div className="leave-fields">
        <EmployeePicker label="Person" name="employee" />
        <label>
          What it is
          <input name="name" required minLength={2} maxLength={60} placeholder="Such as a bonus or an advance" />
        </label>
        <label>
          Paid or taken off
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="earning">Paid to them</option>
            <option value="deduction">Taken off</option>
          </select>
        </label>
        <label>
          Amount
          <input name="amount" type="number" min={0.01} step={0.01} required />
        </label>
      </div>
      {kind === 'earning' && (
        <label className="check">
          <input type="checkbox" name="taxable" defaultChecked /> Taxable
        </label>
      )}
      <div className="row">
        <button type="submit" disabled={busy}>
          Add for this month
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}
