import { useState, type FormEvent } from 'react'
import { api } from '../../api'
import { EmployeePicker, formatDay, readEmployee, useHrMe } from '../../hr'
import { daysText, LeaveState, spanText, todayText, useLoad, type LeaveBalance, type LeaveRequest, type MyLeave as Mine } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, useRun } from '../../RecordParts'
import { LeaveForm } from './LeaveForm'

/** What's left of each type, what's been asked for, and asking for more. */
export default function MyLeave() {
  const me = useHrMe()
  const { data, error, reload } = useLoad<Mine>('/hr/leave/mine')
  return (
    <section className="narrow-wide">
      <RecordHeader
        back={{ to: '/people', label: 'People' }}
        title="My leave"
        meta={data && `Leave year ${formatDay(data.year.from)} to ${formatDay(data.year.to)}`}
        related={[
          { to: '/people/leave/team', label: me?.hr || me?.team ? 'Requests and calendar' : 'Leave calendar' },
          { to: '/people/me', label: 'My details' },
        ]}
      />
      {error && <p className="empty">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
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

export function Balances({ balances }: { balances: LeaveBalance[] }) {
  if (!balances.length) return <p className="empty">HR hasn’t set up any leave types yet.</p>
  return (
    <div className="table-scroll">
      <table className="tickets leave-balances">
        <thead>
          <tr>
            <th>Type</th>
            <th className="qty">Left</th>
            <th className="qty">Waiting for an answer</th>
            <th className="qty">A year</th>
          </tr>
        </thead>
        <tbody>
          {balances.map((b) => (
            <tr key={b.typeId}>
              <td>
                {b.name}
                {!b.paid && <span className="meta">Unpaid</span>}
              </td>
              <td className="qty">{b.balance === null ? <span className="muted">No limit</span> : <strong>{b.balance}</strong>}</td>
              <td className="qty">{b.pending || <span className="muted">0</span>}</td>
              <td className="qty">{b.yearlyDays ?? <span className="muted">No limit</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
