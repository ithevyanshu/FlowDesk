import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../../api'
import { DayTable, MonthPicker, Totals, type DayRow, type Summary } from '../../attendance'
import { formatDay, type Employee } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { ErrorLine, useRun } from '../../RecordParts'

/** Someone's attendance on their page, for HR and the managers above them. */
export function AttendancePanel({ employee }: { employee: Employee }) {
  const thisMonth = todayText().slice(0, 7)
  const [params] = useSearchParams()
  const asked = params.get('month')
  const [month, setMonth] = useState(asked && /^\d{4}-\d\d$/.test(asked) ? asked : thisMonth)
  const path = `/hr/employees/${employee.number}/attendance`
  const { data, reload } = useLoad<{ on: boolean; days: DayRow[]; summary: Summary }>(`${path}?month=${month}`)
  const [picked, setPicked] = useState<DayRow | null>(null)
  const { busy, error, run } = useRun(() => (setPicked(null), reload()))
  if (!data?.on) return null
  return (
    <details className="leave-card" open={!!asked}>
      <summary>Attendance</summary>
      <MonthPicker month={month} last={thisMonth} onChange={(m) => (setPicked(null), setMonth(m))} />
      <Totals of={data.summary} />
      {picked && (
        <form
          className="noteform"
          key={picked.day}
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            void run(() => api(`${path}/${picked.day}`, { method: 'PUT', body: { checkIn: form.get('in') || null, checkOut: form.get('out') || null } }))
          }}
        >
          <h3>Set {formatDay(picked.day)}</h3>
          <div className="leave-fields">
            <label>
              Came in
              <input name="in" type="time" defaultValue={picked.checkIn ?? ''} autoFocus />
            </label>
            <label>
              Left
              <input name="out" type="time" defaultValue={picked.checkOut ?? ''} />
              <span className="hint">Both empty clears the day.</span>
            </label>
          </div>
          <div className="row">
            <button type="submit" disabled={busy}>
              Save the day
            </button>
            <button type="button" className="secondary" onClick={() => setPicked(null)}>
              Cancel
            </button>
          </div>
          <ErrorLine>{error}</ErrorLine>
        </form>
      )}
      <DayTable days={data.days} {...(employee.canEdit && !employee.self && { action: 'Set', onPick: setPicked })} />
    </details>
  )
}
