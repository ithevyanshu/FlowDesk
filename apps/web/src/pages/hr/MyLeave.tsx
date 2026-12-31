import { useState, type FormEvent } from 'react'
import { api } from '../../api'
import { EmployeePicker, formatDay, readEmployee, useHrMe, useHrHome } from '../../hr'
import { daysText, LeaveState, spanText, todayText, useLoad, type LeaveBalance, type LeaveRequest, type MyLeave as Mine } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'
import { LeaveForm } from './LeaveForm'
import { ListTable, type Column } from '../../ListTable'

/** What's left of each type, what's been asked for, and asking for more. */
export default function MyLeave() {
  const home = useHrHome()
  const me = useHrMe()
  const { data, error, reload } = useLoad<Mine>('/hr/leave/mine')
  return (
    <section className="narrow-wide">
      <RecordHeader
        back={home}
        title="My leave"
        meta={data && `Leave year ${formatDay(data.year.from)} to ${formatDay(data.year.to)}`}
        related={[
          { to: '/hr/leave/team', label: me?.hr || me?.team ? 'Requests and calendar' : 'Leave calendar' },
          { to: '/hr/me', label: 'My details' },
        ]}
      />
      {error && <p className="empty">{error}</p>}
      {!data && !error && <Loading />}
      {data && (
        <>
          <Balances balances={data.balances} />
          <h2>Ask for leave</h2>
          <LeaveForm key={data.requests.length} balances={data.balances} approver={data.approver} onDone={reload} />
          <h2>My requests</h2>
          {data.requests.length ? (
            <ul className="corrections">
              {data.requests.map((r) => (
                <Mine key={r.id} request={r} onDone={reload} />
              ))}
            </ul>
          ) : (
            <p className="muted small">None yet.</p>
          )}
          {!!me?.team && <StandIn mine={data} onSaved={reload} />}
        </>
      )}
    </section>
  )
}

const noLimit = <span className="muted">No limit</span>
const BALANCES: Column<LeaveBalance>[] = [
  {
    key: 'type',
    label: 'Type',
    render: (b) => (
      <>
        {b.name}
        {!b.paid && <span className="meta">Unpaid</span>}
      </>
    ),
  },
  { key: 'left', label: 'Left', className: 'qty', render: (b) => (b.balance === null ? noLimit : <strong>{b.balance}</strong>), sortValue: (b) => b.balance },
  { key: 'pending', label: 'Waiting for an answer', className: 'qty', render: (b) => b.pending || <span className="muted">0</span>, sortValue: (b) => b.pending },
  { key: 'yearly', label: 'A year', className: 'qty', render: (b) => b.yearlyDays ?? noLimit, sortValue: (b) => b.yearlyDays },
]

export function Balances({ balances }: { balances: LeaveBalance[] }) {
  return (
    <ListTable list="leave-balances" columns={BALANCES} rows={balances} rowKey={(b) => b.typeId} empty="HR hasn’t set up any leave types yet" />
  )
}

function Mine({ request: r, onDone }: { request: LeaveRequest; onDone: () => void }) {
  const { busy, error, run } = useRun(onDone)
  const today = todayText()
  return (
    <li>
      <p className="leave-line">
        <strong>{spanText(r)}</strong> <LeaveState state={r.state} />
      </p>
      <p className="muted small">
        {r.type}, {daysText(r.days)}, {r.number}
        {r.decidedBy && r.state !== 'pending' && `, ${r.state === 'cancelled' ? 'cancelled' : r.state === 'approved' ? 'approved' : 'declined'} by ${r.decidedBy}`}
      </p>
      {r.reason && <p className="prewrap">{r.reason}</p>}
      {r.note && (
        <p className="prewrap">
          {r.decidedBy ?? 'They'} said: {r.note}
        </p>
      )}
      {(r.state === 'pending' || (r.state === 'approved' && r.fromDay > today)) && (
        <div>
          <button type="button" className="secondary small" disabled={busy} onClick={() => confirm(`Cancel ${r.number}?`) && void run(() => api(`/hr/leave/${r.id}/cancel`, { body: {} }))}>
            Cancel request
          </button>
        </div>
      )}
      <ErrorLine>{error}</ErrorLine>
    </li>
  )
}

/** Managers: who decides for them while they're away. */
function StandIn({ mine, onSaved }: { mine: Mine; onSaved: () => void }) {
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useRun(onSaved)
  return (
    <>
      <h2>When I’m away</h2>
      <form
        className="link-form"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault()
          const text = String(new FormData(e.currentTarget).get('standIn') ?? '')
          setSaved(false)
          void run(async () => {
            await api('/hr/leave/stand-in', { method: 'PUT', body: { employee: await readEmployee(text) } })
            setSaved(true)
          })
        }}
      >
        <EmployeePicker key={mine.standIn?.id} label="Who decides my team’s requests" name="standIn" initial={mine.standIn} hint="Only on days you’re on approved leave. With nobody here, your own manager does." />
        <button type="submit" disabled={busy}>
          Save
        </button>
      </form>
      {saved && !error && (
        <p role="status" className="notice">
          Saved.
        </p>
      )}
      <ErrorLine>{error}</ErrorLine>
    </>
  )
}
