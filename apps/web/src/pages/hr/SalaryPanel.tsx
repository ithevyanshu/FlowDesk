import { useState, type FormEvent } from 'react'
import { api } from '../../api'
import { formatDay, type Employee } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { money, type Component, type Rate } from '../../pay'
import { ErrorLine, useRun } from '../../RecordParts'

interface Salary {
  id: string
  startsOn: string
  addedBy: string
  amounts: Record<string, number>
  pf: boolean
  esi: boolean
  professionalTax: string
  taxRegime: string
  yearlyDeductions: number
  earlierIncome: number
  earlierTax: number
  monthlyTax: number | null
}

/** What someone is paid. Theirs and HR's alone; for HR it's read only when opened, as that's logged. */
export function SalaryPanel({ employee }: { employee: Employee }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="leave-card" onToggle={(e) => e.currentTarget.open && setOpen(true)}>
      <summary>Pay</summary>
      {open && <Pay employee={employee} />}
    </details>
  )
}

function Pay({ employee }: { employee: Employee }) {
  const path = `/hr/employees/${employee.number}/salary`
  const { data, error, reload } = useLoad<{ components: Component[]; history: Salary[] }>(path)
  const [editing, setEditing] = useState(false)
  if (error) return <p className="error">{error}</p>
  if (!data) return null
  const name = (id: string) => data.components.find((c) => c.id === id)?.name ?? ''
  const mayEdit = employee.canEdit && !employee.self
  return (
    <>
      {data.history.length === 0 && <p className="empty">No pay is entered.</p>}
      <ul className="corrections">
        {data.history.map((s) => (
          <li key={s.id}>
            <strong>From {formatDay(s.startsOn)}</strong>
            <span className="meta">
              {Object.entries(s.amounts)
                .filter(([, n]) => n > 0)
                .map(([id, n]) => `${name(id)} ${money(n)}`)
                .join('; ')}
            </span>
            <span className="meta">{[s.pf && 'PF', s.esi && 'ESI', s.professionalTax && `professional tax ${s.professionalTax}`, s.monthlyTax !== null ? `income tax ${money(s.monthlyTax)} a month` : s.taxRegime && `income tax ${s.taxRegime}`].filter(Boolean).join(', ') || 'Nothing taken off'}</span>
          </li>
        ))}
      </ul>
      {mayEdit && !editing && (
        <button type="button" className="secondary" onClick={() => setEditing(true)}>
          {data.history.length ? 'Change their pay' : 'Enter their pay'}
        </button>
      )}
      {editing && <SalaryForm path={path} parts={data.components} now={data.history[0]} onDone={() => (setEditing(false), reload())} onCancel={() => setEditing(false)} />}
    </>
  )
}

function SalaryForm({ path, parts, now, onDone, onCancel }: { path: string; parts: Component[]; now?: Salary; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone)
  const rates = useLoad<Rate[]>('/hr/payroll/rates')
  const names = (kind: string) => [...new Set(rates.data?.filter((r) => r.kind === kind).map((r) => r.name))]
  // What came before FlowDesk counts for one tax year, April to March.
  const taxYear = (day: string) => Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 4 ? 1 : 0)
  const same = !!now && taxYear(now.startsOn) === taxYear(todayText())
  const shown = parts.filter((c) => c.active || now?.amounts[c.id])
  if (!shown.length) return <p className="empty">Add the parts of pay under Payroll setup first.</p>
  if (!rates.data) return null
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const num = (k: string) => Number(form.get(k)) || 0
        void run(() =>
          api(path, {
            method: 'PUT',
            body: {
              startsOn: `${String(form.get('month'))}-01`,
              amounts: Object.fromEntries(shown.map((c) => [c.id, num(c.id)])),
              pf: form.has('pf'),
              esi: form.has('esi'),
              professionalTax: form.get('professionalTax'),
              taxRegime: form.get('taxRegime'),
              yearlyDeductions: num('yearlyDeductions'),
              earlierIncome: num('earlierIncome'),
              earlierTax: num('earlierTax'),
              monthlyTax: form.get('monthlyTax') ? num('monthlyTax') : null,
            },
          }),
        )
      }}
    >
      <div className="leave-fields">
        <label>
          From the month of
          <input type="month" name="month" required defaultValue={todayText().slice(0, 7)} pattern="20\d\d-\d\d" />
        </label>
        {shown.map((c) => (
          <label key={c.id}>
            {c.name} a month
            <input name={c.id} type="number" min={0} step={0.01} defaultValue={now?.amounts[c.id] ?? ''} />
            {c.kind === 'deduction' && <span className="hint">Taken off</span>}
          </label>
        ))}
      </div>
      <label className="check">
        <input type="checkbox" name="pf" defaultChecked={now?.pf} /> PF
      </label>
      <label className="check">
        <input type="checkbox" name="esi" defaultChecked={now?.esi} /> ESI
      </label>
      <div className="leave-fields">
        {(
          [
            ['professionalTax', 'Professional tax', 'professional_tax'],
            ['taxRegime', 'Income tax', 'income_tax'],
          ] as const
        ).map(([key, label, kind]) => (
          <label key={key}>
            {label}
            <select name={key} defaultValue={now?.[key] ?? ''}>
              <option value="">None</option>
              {names(kind).map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        ))}
        <label>
          Tax-saving deductions this year
          <input name="yearlyDeductions" type="number" min={0} step={0.01} defaultValue={now?.yearlyDeductions ?? 0} />
          <span className="hint">What you’ve accepted proof of, if the regime allows it.</span>
        </label>
        <label>
          Taxable pay this tax year, before FlowDesk
          <input name="earlierIncome" type="number" min={0} step={0.01} defaultValue={same ? now.earlierIncome : 0} />
          <span className="hint">From an earlier employer, or your payroll until now. It counts until March.</span>
        </label>
        <label>
          Income tax already taken on it
          <input name="earlierTax" type="number" min={0} step={0.01} defaultValue={same ? now.earlierTax : 0} />
        </label>
        <label>
          Or this much income tax a month
          <input name="monthlyTax" type="number" min={0} step={0.01} defaultValue={now?.monthlyTax ?? ''} />
          <span className="hint">Used instead of the calculation.</span>
        </label>
      </div>
      <div className="row">
        <button type="submit" disabled={busy}>
          Save their pay
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}
