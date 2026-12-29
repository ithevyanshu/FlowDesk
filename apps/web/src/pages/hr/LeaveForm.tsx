import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError } from '../../api'
import { formatDay } from '../../hr'
import { daysText, type LeaveBalance } from '../../leave'
import { ErrorLine, useRun } from '../../RecordParts'

interface Preview {
  days: number
  free: { day: string; name: string }[]
  left: number | null
}

/** Asking for leave: what it takes and leaves shows before it's sent. For HR, `employee` is whose leave they enter. */
export function LeaveForm({ balances, approver, employee, onDone }: { balances: LeaveBalance[]; approver?: string; employee?: string; onDone: () => void }) {
  const types = balances.filter((b) => b.usable)
  const [typeId, setTypeId] = useState(types[0]?.typeId ?? '')
  const [fromDay, setFrom] = useState('')
  const [toDay, setTo] = useState('')
  const [half, setHalf] = useState({ start: false, end: false })
  const [seen, setSeen] = useState<{ key: string; result?: Preview; problem?: string } | null>(null)
  const { busy, error, run } = useRun(onDone, 'Could not send it. Try again.')
  const type = types.find((t) => t.typeId === typeId)
  const until = toDay || fromDay
  const one = fromDay === until
  const span = { typeId, fromDay, toDay: until, halfStart: !!type?.halfDays && half.start, halfEnd: !!type?.halfDays && half.end && !(one && half.start), ...(employee && { employee }) }
  const key = fromDay && typeId && until >= fromDay ? JSON.stringify(span) : ''

  useEffect(() => {
    if (!key) return
    let current = true
    api<Preview>('/hr/leave/preview', { body: JSON.parse(key) })
      .then((result) => current && setSeen({ key, result }))
      .catch((e) => current && setSeen({ key, problem: e instanceof ApiError ? e.message : 'Could not count the days' }))
    return () => {
      current = false
    }
  }, [key])
  const preview = seen?.key === key ? seen : null

  if (!types.length) return <p className="empty">There’s no leave to ask for yet. {employee ? 'Add leave types in Leave setup.' : 'HR sets that up.'}</p>
  return (
    <form
      className="noteform leave-form"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = e.currentTarget
        void run(async () => {
          await api('/hr/leave', { body: { ...span, reason: new FormData(form).get('reason') } })
          form.reset()
          setFrom('')
          setTo('')
          setHalf({ start: false, end: false })
        })
      }}
    >
      <div className="leave-fields">
        <label>
          Type
          <select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            {types.map((t) => (
              <option key={t.typeId} value={t.typeId}>
                {t.name}
                {t.balance !== null && ` (${daysText(t.balance)} left)`}
              </option>
            ))}
          </select>
        </label>
        <label>
          First day
          <input type="date" required value={fromDay} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          Last day
          <input type="date" value={toDay} min={fromDay || undefined} onChange={(e) => setTo(e.target.value)} />
          <span className="hint">Leave empty for one day.</span>
        </label>
      </div>
      {type?.halfDays && fromDay && (
        <div className="leave-halves">
          <label className="check">
            <input type="checkbox" checked={half.start} onChange={(e) => setHalf((h) => ({ start: e.target.checked, end: one && e.target.checked ? false : h.end }))} />
            {one ? 'Only the second half of the day' : 'Start at midday on the first day'}
          </label>
          <label className="check">
            <input type="checkbox" checked={half.end} onChange={(e) => setHalf((h) => ({ end: e.target.checked, start: one && e.target.checked ? false : h.start }))} />
            {one ? 'Only the first half of the day' : 'End at midday on the last day'}
          </label>
        </div>
      )}
      <label>
        Reason {!type?.documentNeeded && '(optional)'}
        <textarea name="reason" rows={2} maxLength={2000} required={type?.documentNeeded} />
        <span className="hint">
          Only {employee ? 'they' : 'you'} and HR see this, not {employee ? 'their' : 'your'} manager.{type?.documentNeeded && ' HR will want a document for this type.'}
        </span>
      </label>
      <p role="status" className={preview?.problem ? 'error' : 'leave-count'}>
        {preview?.problem ??
          (preview?.result &&
            (preview.result.days
              ? `${daysText(preview.result.days)}${preview.result.left === null ? '' : `, leaving ${daysText(preview.result.left)}`}.${preview.result.free.length ? ` ${preview.result.free.map((f) => `${f.name} (${formatDay(f.day)})`).join(', ')} doesn’t count.` : ''}`
              : 'Those are all days off already.'))}
      </p>
      <ErrorLine>{error}</ErrorLine>
      <div className="row">
        <button type="submit" disabled={busy || !preview?.result?.days}>
          {busy ? 'Sending…' : employee ? 'Enter leave' : 'Ask for leave'}
        </button>
        {approver && <span className="muted small">{approver} decides.</span>}
      </div>
    </form>
  )
}
