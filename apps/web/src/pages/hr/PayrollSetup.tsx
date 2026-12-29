import { useState, type FormEvent } from 'react'
import { api } from '../../api'
import { formatDay } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { money, RATE_LABEL, type Component, type Rate, type RateKind } from '../../pay'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'

const FLAGS = [
  ['prorated', 'Less for days not paid'],
  ['taxable', 'Taxable'],
  ['countsForPf', 'Counts for PF'],
  ['countsForEsi', 'Counts for ESI'],
] as const

/** What pay is made of, and the rates with the day each starts. HR only. */
export default function PayrollSetup() {
  const parts = useLoad<Component[]>('/hr/payroll/components')
  const rates = useLoad<Rate[]>('/hr/payroll/rates')
  const [editing, setEditing] = useState<string | null>(null)
  const [adding, setAdding] = useState<RateKind | null>(null)
  const remove = useRun(rates.reload)
  const [today] = useState(todayText)
  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/hr/payroll', label: 'Payroll' }} title="Payroll setup" />
      <h2>Parts of pay</h2>
      <p className="muted small">Such as basic pay, house rent allowance or a canteen deduction. PF, ESI and taxes are worked out: don’t add them here.</p>
      <ErrorLine>{parts.error}</ErrorLine>
      {!parts.data && !parts.error && <Loading />}
      <ul className="corrections">
        {parts.data?.map((c) =>
          editing === c.id ? (
            <li key={c.id}>
              <PartForm part={c} onDone={() => (setEditing(null), parts.reload())} onCancel={() => setEditing(null)} />
            </li>
          ) : (
            <li key={c.id}>
              <strong>{c.name}</strong>
              {!c.active && ' (not in use)'}
              <span className="meta">{[c.kind === 'earning' ? 'Paid' : 'Taken off', ...FLAGS.filter(([k]) => c[k]).map(([, label]) => label[0].toLowerCase() + label.slice(1))].join(', ')}</span>
              <button type="button" className="link" onClick={() => setEditing(c.id)} aria-label={`Change ${c.name}`}>
                Change
              </button>
            </li>
          ),
        )}
      </ul>
      {editing === 'new' ? (
        <PartForm onDone={() => (setEditing(null), parts.reload())} onCancel={() => setEditing(null)} />
      ) : (
        <button type="button" className="secondary" onClick={() => setEditing('new')}>
          Add a part
        </button>
      )}

      <h2>Rates and limits</h2>
      <p className="muted small">FlowDesk comes with none. Take each from the official notice, or ask your accountant, and enter it with the day it starts. When one changes, add the new one: earlier months keep theirs.</p>
      <ErrorLine>{rates.error}</ErrorLine>
      {!rates.data && !rates.error && <Loading />}
      <ErrorLine>{remove.error}</ErrorLine>
      {(Object.keys(RATE_LABEL) as RateKind[]).map((kind) => (
        <section key={kind} aria-labelledby={`rate-${kind}`}>
          <h3 id={`rate-${kind}`}>{RATE_LABEL[kind]}</h3>
          <ul className="corrections">
            {rates.data
              ?.filter((r) => r.kind === kind)
              .map((r) => (
                <li key={r.id}>
                  <strong>{[r.name, `from ${formatDay(r.startsOn)}`].filter(Boolean).join(', ')}</strong>
                  {r.startsOn > today && ' (not yet)'}
                  <span className="meta">{describe(r)}</span>
                  <button type="button" className="link" disabled={remove.busy} onClick={() => window.confirm('Remove this rate? Months already finished keep their figures.') && void remove.run(() => api(`/hr/payroll/rates/${r.id}`, { method: 'DELETE' }))}>
                    Remove
                  </button>
                </li>
              ))}
          </ul>
          {adding === kind ? (
            <RateForm kind={kind} latest={rates.data?.find((r) => r.kind === kind)} onDone={() => (setAdding(null), rates.reload())} onCancel={() => setAdding(null)} />
          ) : (
            <button type="button" className="secondary" onClick={() => setAdding(kind)}>
              Add {kind === 'pf' ? 'a PF rate' : kind === 'esi' ? 'an ESI rate' : kind === 'professional_tax' ? 'a state’s professional tax' : 'a tax regime'}
            </button>
          )}
        </section>
      ))}
    </section>
  )
}

function describe({ data: d }: Rate) {
  const n = (k: string) => d[k] as number
  const most = (k: string, before: string) => (d[k] === null ? '' : `${before} ${money(n(k))}`)
  const slabs = (d.slabs ?? []).map((s) => `from ${money(s.from)}: ${s.percent !== undefined ? `${s.percent}%` : money(s.amount ?? 0)}`)
  const facts =
    d.kind === 'pf'
      ? [`employee ${n('employeePercent')}%`, `employer ${n('employerPercent')}%`, `of it pension ${n('pensionPercent')}%`, most('wageCeiling', d.capped ? 'on wages up to' : 'on all wages, pension up to')]
      : d.kind === 'esi'
        ? [`employee ${n('employeePercent')}%`, `employer ${n('employerPercent')}%`, most('wageLimit', 'wages up to')]
        : d.kind === 'professional_tax'
          ? slabs
          : [...slabs, `less ${money(n('standardDeduction'))} first`, most('rebateUpTo', 'nothing up to'), `cess ${n('cessPercent')}%`]
  return facts.filter(Boolean).join('; ')
}

function PartForm({ part, onDone, onCancel }: { part?: Component; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const body = { name: form.get('name'), kind: form.get('kind'), active: !part || form.has('active'), ...Object.fromEntries(FLAGS.map(([k]) => [k, form.has(k)])) }
        void run(() => api(`/hr/payroll/components${part ? `/${part.id}` : ''}`, { method: part ? 'PUT' : 'POST', body }))
      }}
    >
      <div className="leave-fields">
        <label>
          Name
          <input name="name" required minLength={2} maxLength={60} defaultValue={part?.name} autoFocus />
        </label>
        <label>
          Paid or taken off
          <select name="kind" defaultValue={part?.kind}>
            <option value="earning">Paid</option>
            <option value="deduction">Taken off</option>
          </select>
        </label>
      </div>
      {FLAGS.map(([k, label]) => (
        <label className="check" key={k}>
          <input type="checkbox" name={k} defaultChecked={part ? part[k] : k !== 'countsForPf'} /> {label}
        </label>
      ))}
      {part && (
        <label className="check">
          <input type="checkbox" name="active" defaultChecked={part.active} /> In use
        </label>
      )}
      <div className="row">
        <button type="submit" disabled={busy}>
          Save
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

function Num({ label, name, value, optional, percent, hint }: { label: string; name: string; value?: unknown; optional?: boolean; percent?: boolean; hint?: string }) {
  return (
    <label>
      {label}
      <input name={name} type="number" min={0} max={percent ? 100 : undefined} step={0.01} required={!optional} defaultValue={typeof value === 'number' ? value : ''} />
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

/** Starts from the latest one, so a change is only what changed. */
function RateForm({ kind, latest, onDone, onCancel }: { kind: RateKind; latest?: Rate; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone)
  const was = latest?.data ?? ({} as Partial<Rate['data']>)
  const [slabs, setSlabs] = useState(() => (was.slabs ?? [{ from: 0 }]).map((s, i) => ({ ...s, key: i })))
  const named = kind === 'professional_tax' || kind === 'income_tax'
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const num = (k: string) => Number(form.get(k))
        const maybe = (k: string) => (form.get(k) ? num(k) : null)
        const rows = slabs.map((s) => ({ from: num(`from${s.key}`), ...(kind === 'income_tax' ? { percent: num(`rate${s.key}`) } : { amount: num(`rate${s.key}`), specialAmount: maybe(`special${s.key}`) }) }))
        const data = {
          pf: () => ({ employeePercent: num('employeePercent'), employerPercent: num('employerPercent'), pensionPercent: num('pensionPercent'), wageCeiling: maybe('wageCeiling'), capped: form.has('capped'), rounding: form.get('rounding') }),
          esi: () => ({ employeePercent: num('employeePercent'), employerPercent: num('employerPercent'), wageLimit: maybe('wageLimit'), rounding: form.get('rounding') }),
          professional_tax: () => ({ slabs: rows, specialMonth: maybe('specialMonth') }),
          income_tax: () => ({ slabs: rows, standardDeduction: num('standardDeduction'), rebateUpTo: maybe('rebateUpTo'), marginalRelief: form.has('marginalRelief'), cessPercent: num('cessPercent'), surchargeOver: maybe('surchargeOver') }),
        }[kind]()
        void run(() => api('/hr/payroll/rates', { body: { startsOn: form.get('startsOn'), name: form.get('name') ?? '', data: { kind, ...data } } }))
      }}
    >
      <div className="leave-fields">
        <label>
          Starts on
          <input type="date" name="startsOn" required min="2000-01-01" autoFocus />
        </label>
        {named && (
          <label>
            {kind === 'income_tax' ? 'Regime' : 'State'}
            <input name="name" required minLength={2} maxLength={60} defaultValue={latest?.name} />
            <span className="hint">Use the same name each time it changes.</span>
          </label>
        )}
        {!named && (
          <>
            <Num label="Employee, %" name="employeePercent" value={was.employeePercent} percent />
            <Num label="Employer, %" name="employerPercent" value={was.employerPercent} percent />
          </>
        )}
        {kind === 'pf' && (
          <>
            <Num label="Of the employer’s, pension, %" name="pensionPercent" value={was.pensionPercent} percent />
            <Num label="Wage ceiling a month" name="wageCeiling" value={was.wageCeiling} optional hint="Empty if there is none." />
          </>
        )}
        {kind === 'esi' && <Num label="Wage limit a month" name="wageLimit" value={was.wageLimit} optional hint="Over it you’re told to check; ESI is still taken." />}
        {!named && (
          <label>
            Rounding
            <select name="rounding" defaultValue={(was.rounding as string) ?? 'nearest'}>
              <option value="nearest">To the nearest rupee</option>
              <option value="up">Up to the next rupee</option>
              <option value="none">None</option>
            </select>
          </label>
        )}
        {kind === 'income_tax' && (
          <>
            <Num label="Standard deduction a year" name="standardDeduction" value={was.standardDeduction ?? 0} />
            <Num label="No tax up to, by rebate" name="rebateUpTo" value={was.rebateUpTo} optional hint="Taxable income a year. Empty if there is none." />
            <Num label="Cess, %" name="cessPercent" value={was.cessPercent ?? 0} percent />
            <Num label="Surcharge starts at" name="surchargeOver" value={was.surchargeOver} optional hint="It isn’t worked out: you’re told who is over it." />
          </>
        )}
        {kind === 'professional_tax' && (
          <label>
            Month with another amount
            <select name="specialMonth" defaultValue={(was.specialMonth as number) ?? ''}>
              <option value="">None</option>
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {new Date(Date.UTC(2026, i, 1)).toLocaleString(undefined, { month: 'long', timeZone: 'UTC' })}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {kind === 'pf' && (
        <label className="check">
          <input type="checkbox" name="capped" defaultChecked={was.capped !== false} /> Only on wages up to the ceiling
        </label>
      )}
      {kind === 'income_tax' && (
        <label className="check">
          <input type="checkbox" name="marginalRelief" defaultChecked={was.marginalRelief !== false} /> Just over the rebate limit, tax is no more than what’s over it
        </label>
      )}
      {named && (
        <fieldset>
          <legend>{kind === 'income_tax' ? 'Slabs of taxable income a year' : 'Slabs of gross pay a month'}</legend>
          {slabs.map((s) => (
            <div className="leave-fields" key={s.key}>
              <Num label="From" name={`from${s.key}`} value={s.from} />
              <Num label={kind === 'income_tax' ? 'Rate, %' : 'Amount'} name={`rate${s.key}`} value={s.percent ?? s.amount} percent={kind === 'income_tax'} />
              {kind === 'professional_tax' && <Num label="Amount in that other month" name={`special${s.key}`} value={s.specialAmount} optional />}
              {slabs.length > 1 && (
                <button type="button" className="link" onClick={() => setSlabs(slabs.filter((x) => x.key !== s.key))}>
                  Remove slab
                </button>
              )}
            </div>
          ))}
          <button type="button" className="secondary small" disabled={slabs.length >= 20} onClick={() => setSlabs([...slabs, { from: NaN, key: Math.max(...slabs.map((s) => s.key)) + 1 }])}>
            Add a slab
          </button>
        </fieldset>
      )}
      <div className="row">
        <button type="submit" disabled={busy}>
          Add the rate
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}
