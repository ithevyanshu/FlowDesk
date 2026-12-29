import { useState, type FormEvent } from 'react'
import { api } from '../../api'
import { formatDay } from '../../hr'
import { ENTRY_LABEL, LeaveState, spanText, todayText, useLoad, type LeaveBalance, type LeaveEntry, type LeaveRequest } from '../../leave'
import { ErrorLine, useRun } from '../../RecordParts'
import { LeaveForm } from './LeaveForm'
import { Balances } from './MyLeave'

/** Someone's leave on their page, for HR: every entry behind a balance, entering leave, and correcting. */
export function LeavePanel({ number, own }: { number: string; own: boolean }) {
  const { data, error, reload } = useLoad<{ balances: LeaveBalance[]; entries: LeaveEntry[]; requests: LeaveRequest[] }>(`/hr/employees/${number}/leave`)
  const [doing, setDoing] = useState<'enter' | 'correct' | null>(null)
  const adjust = useRun(() => (setDoing(null), reload()))
  const cancel = useRun(reload)
  const today = todayText()
  if (error) return <p className="error">{error}</p>
  if (!data) return null
  return (
    <section aria-labelledby="leave-title">
      <div className="related-list-head">
        <h2 id="leave-title">Leave</h2>
        {!own && data.balances.length > 0 && (
          <span className="related-list-actions">
            <button type="button" className="secondary small" onClick={() => setDoing(doing === 'enter' ? null : 'enter')}>
              Enter leave
            </button>
            <button type="button" className="secondary small" onClick={() => setDoing(doing === 'correct' ? null : 'correct')}>
              Correct a balance
            </button>
          </span>
        )}
      </div>
      <Balances balances={data.balances} />
      {doing === 'enter' && <LeaveForm balances={data.balances} employee={number} onDone={() => (setDoing(null), reload())} />}
      {doing === 'correct' && (
        <form
          className="noteform"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            void adjust.run(() => api(`/hr/employees/${number}/leave`, { body: { typeId: form.get('typeId'), days: Number(form.get('days')), reason: form.get('reason') } }))
          }}
        >
          <div className="leave-fields">
            <label>
              Type
              <select name="typeId">
                {data.balances
                  .filter((b) => b.balance !== null)
                  .map((b) => (
                    <option key={b.typeId} value={b.typeId}>
                      {b.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Days to add
              <input name="days" type="number" step={0.25} min={-366} max={366} required />
              <span className="hint">Less than 0 takes days away.</span>
            </label>
            <label>
              Why
              <input name="reason" required minLength={3} maxLength={500} />
              <span className="hint">They see this.</span>
            </label>
          </div>
          <div className="row">
            <button type="submit" disabled={adjust.busy}>
              Add correction
            </button>
          </div>
          <ErrorLine>{adjust.error}</ErrorLine>
        </form>
      )}
      {data.requests.length > 0 && (
        <ul className="link-list">
          {data.requests.map((r) => (
            <li key={r.id}>
              <span className="link-title">
                {spanText(r)}{' '}
                <span className="muted">
                  {r.type}, {r.number}
                </span>
              </span>
              <LeaveState state={r.state} />
              {!own && (r.state === 'pending' || r.state === 'approved') && r.toDay >= today && (
                <button type="button" className="link" disabled={cancel.busy} onClick={() => confirm(`Cancel ${r.number}? The days go back to their balance.`) && void cancel.run(() => api(`/hr/leave/${r.id}/cancel`, { body: {} }))} aria-label={`Cancel ${r.number}`}>
                  Cancel
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ErrorLine>{cancel.error}</ErrorLine>
      {data.entries.length > 0 && (
        <details className="leave-card">
          <summary>How the balances came about</summary>
          <div className="table-scroll">
            <table className="tickets people-table">
              <thead>
                <tr>
                  <th>Day</th>
                  <th>Type</th>
                  <th>What</th>
                  <th className="qty">Days</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {data.entries.map((e) => (
                  <tr key={e.id}>
                    <td className="date">{formatDay(e.day)}</td>
                    <td>{e.type}</td>
                    <td>
                      {ENTRY_LABEL[e.kind]}
                      {(e.request || e.reason) && <span className="meta">{[e.request, e.reason].filter(Boolean).join(', ')}</span>}
                    </td>
                    <td className="qty">{e.days > 0 ? `+${e.days}` : e.days}</td>
                    <td>{e.actor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  )
}
