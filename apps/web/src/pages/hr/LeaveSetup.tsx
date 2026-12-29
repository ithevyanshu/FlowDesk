import { useState, type FormEvent } from 'react'
import { api } from '../../api'
import { formatDay, TYPE_LABEL, type EmploymentType } from '../../hr'
import { useLoad } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'
import { CsvImport } from './CsvImport'

interface LeaveType {
  id: string
  name: string
  paid: boolean
  accrual: 'yearly' | 'monthly' | 'none'
  yearlyDays: number
  carryForwardDays: number
  halfDays: boolean
  documentNeeded: boolean
  employmentTypes: EmploymentType[]
  active: boolean
}
interface Calendar {
  id: string
  name: string
  usual: boolean
  workingHours: { day: number }[]
  holidays: { date: string; name: string }[]
}
interface Settings {
  leaveYearStart: number
  calendarId: string | null
}
const ACCRUAL = { yearly: 'All at the start of the year', monthly: 'A twelfth each month', none: 'No balance: as many as are approved' }
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, i, 1))))

/** Leave types, the leave year, working days and holidays, and what people had before. HR only. */
export default function LeaveSetup() {
  const types = useLoad<LeaveType[]>('/hr/leave/types')
  const calendars = useLoad<Calendar[]>('/hr/calendars')
  const settings = useLoad<Settings>('/hr/settings')
  const [open, setOpen] = useState<string | null>(null)
  const starter = useRun(types.reload)
  const year = useRun(settings.reload)
  const added = useRun(calendars.reload)
  const failed = types.error || calendars.error || settings.error
  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/hr/leave/team', label: 'Leave requests' }} title="Leave setup" related={[{ to: '/hr/leave/report', label: 'Leave report' }]} />
      <ErrorLine>{failed}</ErrorLine>
      <section className="form hr-setup" aria-labelledby="leave-types">
        <h2 id="leave-types">Leave types</h2>
        {!types.data && !failed && <Loading />}
        {types.data?.length === 0 && (
          <>
            <p className="muted small">None yet. Start from casual, sick, earned and unpaid leave and set the days your own policy gives, or add your own.</p>
            <div>
              <button type="button" className="secondary" disabled={starter.busy} onClick={() => void starter.run(() => api('/hr/leave/types/starter', { body: {} }))}>
                Add the usual four
              </button>
            </div>
            <ErrorLine>{starter.error}</ErrorLine>
          </>
        )}
        {!!types.data?.length && (
          <ul className="link-list">
            {types.data.map((t) =>
              open === t.id ? (
                <li key={t.id}>
                  <TypeForm type={t} onDone={() => (setOpen(null), types.reload())} onCancel={() => setOpen(null)} />
                </li>
              ) : (
                <li key={t.id}>
                  <span className="link-title">
                    {t.name}{' '}
                    <span className="muted">
                      {t.accrual === 'none' ? 'no balance' : `${t.yearlyDays} days a year, ${t.accrual === 'monthly' ? 'monthly' : 'all at once'}, keeps ${t.carryForwardDays}`}
                      {!t.paid && ', unpaid'}
                    </span>
                  </span>
                  {!t.active && <span className="muted">Not in use</span>}
                  <button type="button" className="link" onClick={() => setOpen(t.id)} aria-label={`Change ${t.name}`}>
                    Change
                  </button>
                </li>
              ),
            )}
          </ul>
        )}
        {open === 'new' ? (
          <TypeForm onDone={() => (setOpen(null), types.reload())} onCancel={() => setOpen(null)} />
        ) : (
          <div>
            <button type="button" onClick={() => setOpen('new')}>
              Add leave type
            </button>
          </div>
        )}
      </section>

      {settings.data && calendars.data && (
        <section className="form hr-setup" aria-labelledby="leave-year">
          <h2 id="leave-year">Leave year and usual calendar</h2>
          <form
            className="link-form"
            key={JSON.stringify(settings.data)}
            onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              void year.run(() => api('/hr/settings', { method: 'PATCH', body: { leaveYearStart: Number(form.get('start')), calendarId: form.get('calendar') || null } }))
            }}
          >
            <label>
              The leave year starts in
              <select name="start" defaultValue={settings.data.leaveYearStart}>
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
              <span className="hint">Set this before adding types: it can’t move once leave is credited.</span>
            </label>
            <label>
              People follow
              <select name="calendar" defaultValue={settings.data.calendarId ?? calendars.data.find((c) => c.usual)?.id}>
                {calendars.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <span className="hint">Unless their own record says another.</span>
            </label>
            <button type="submit" disabled={year.busy}>
              Save
            </button>
          </form>
          <ErrorLine>{year.error}</ErrorLine>
        </section>
      )}

      <section className="form hr-setup" aria-labelledby="leave-calendars">
        <h2 id="leave-calendars">Working days and holidays</h2>
        <p className="muted small">Leave doesn’t use up weekends and holidays. SLA clocks use these calendars too, so a holiday added here also stops theirs.</p>
        {calendars.data?.map((c) => (
          <CalendarCard key={c.id} calendar={c} onSaved={calendars.reload} />
        ))}
        <form
          className="noteform"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const form = e.currentTarget
            const data = new FormData(form)
            void added.run(async () => {
              await api('/hr/calendars', { body: { name: data.get('name'), days: data.getAll('day').map(Number) } })
              form.reset()
            })
          }}
        >
          <label>
            Another calendar, for a site or shift with other days
            <input name="name" required minLength={2} maxLength={80} placeholder="Pune office" />
          </label>
          <fieldset className="leave-halves">
            <legend className="sr-only">Working days</legend>
            {WEEK.map((d, i) => (
              <label key={d} className="check">
                <input type="checkbox" name="day" value={i} defaultChecked={i > 0 && i < 6} /> {d}
              </label>
            ))}
          </fieldset>
          <div className="row">
            <button type="submit" className="secondary" disabled={added.busy}>
              Add calendar
            </button>
          </div>
          <ErrorLine>{added.error}</ErrorLine>
        </form>
      </section>

      <section className="form hr-setup" aria-labelledby="leave-opening">
        <h2 id="leave-opening">Balances from before</h2>
        <CsvImport
          path="/hr/leave/opening"
          columns={['employee', 'leave_type', 'days']}
          template="flowdesk-leave-balances-template.csv"
          about="What each person had left the day you start here, one line for each type. Write the employee as their number or work email. Each can be brought in once; after that, correct a balance on the person’s own page."
          noun={['balance', 'balances']}
        />
      </section>
    </section>
  )
}

function TypeForm({ type: t, onDone, onCancel }: { type?: LeaveType; onDone: () => void; onCancel: () => void }) {
  const [accrual, setAccrual] = useState(t?.accrual ?? 'yearly')
  const { busy, error, run } = useRun(onDone)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const body = {
          name: form.get('name'),
          accrual,
          yearlyDays: Number(form.get('yearlyDays') ?? 0),
          carryForwardDays: Number(form.get('carryForwardDays') ?? 0),
          paid: form.has('paid'),
          halfDays: form.has('halfDays'),
          documentNeeded: form.has('documentNeeded'),
          employmentTypes: form.getAll('employmentTypes'),
          active: t ? form.has('active') : true,
        }
        void run(() => api(t ? `/hr/leave/types/${t.id}` : '/hr/leave/types', { method: t ? 'PATCH' : 'POST', body }))
      }}
    >
      <div className="leave-fields">
        <label>
          Name
          <input name="name" required minLength={2} maxLength={80} defaultValue={t?.name} />
        </label>
        <label>
          Days are given
          <select value={accrual} onChange={(e) => setAccrual(e.target.value as typeof accrual)}>
            {Object.entries(ACCRUAL).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {accrual !== 'none' && (
          <>
            <label>
              Days a year
              <input name="yearlyDays" type="number" min={0} max={366} step={0.5} required defaultValue={t?.yearlyDays ?? 12} />
            </label>
            <label>
              Kept into the next year, at most
              <input name="carryForwardDays" type="number" min={0} max={366} step={0.5} required defaultValue={t?.carryForwardDays ?? 0} />
            </label>
          </>
        )}
      </div>
      <div className="leave-halves">
        <label className="check">
          <input type="checkbox" name="paid" defaultChecked={t?.paid ?? true} /> Paid
        </label>
        <label className="check">
          <input type="checkbox" name="halfDays" defaultChecked={t?.halfDays ?? true} /> Half days allowed
        </label>
        <label className="check">
          <input type="checkbox" name="documentNeeded" defaultChecked={t?.documentNeeded} /> HR wants a document
        </label>
        {t && (
          <label className="check">
            <input type="checkbox" name="active" defaultChecked={t.active} /> In use
          </label>
        )}
      </div>
      <fieldset className="leave-halves">
        <legend className="small">Who gets it</legend>
        {Object.entries(TYPE_LABEL).map(([k, l]) => (
          <label key={k} className="check">
            <input type="checkbox" name="employmentTypes" value={k} defaultChecked={t ? t.employmentTypes.includes(k as EmploymentType) : k !== 'contractor'} /> {l}
          </label>
        ))}
      </fieldset>
      {t && accrual !== 'none' && <p className="muted small">What’s been credited stays as it is. New days a year count from the next credit.</p>}
      <div className="row">
        <button type="submit" disabled={busy}>
          {t ? 'Save' : 'Add leave type'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

function CalendarCard({ calendar: c, onSaved }: { calendar: Calendar; onSaved: () => void }) {
  const { busy, error, run } = useRun(onSaved)
  const works = WEEK.filter((_, i) => c.workingHours.some((h) => h.day === i))
  return (
    <details className="leave-card">
      <summary>
        {c.name} <span className="muted small">{works.length === 5 && !works.includes('Sunday') && !works.includes('Saturday') ? 'Monday to Friday' : works.join(', ')}</span>
      </summary>
      {c.holidays.length > 0 ? (
        <ul className="link-list">
          {c.holidays.map((h) => (
            <li key={h.date}>
              <span className="link-title">{h.name}</span>
              <span className="muted">{formatDay(h.date)}</span>
              <button type="button" className="link" disabled={busy} onClick={() => void run(() => api(`/hr/calendars/${c.id}/holidays/${h.date}`, { method: 'DELETE' }))} aria-label={`Remove ${h.name}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No holidays yet.</p>
      )}
      <form
        className="link-form"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault()
          const form = e.currentTarget
          const data = new FormData(form)
          void run(async () => {
            await api(`/hr/calendars/${c.id}/holidays/${data.get('day')}`, { method: 'PUT', body: { name: data.get('name') } })
            form.reset()
          })
        }}
      >
        <label>
          Day
          <input name="day" type="date" required />
        </label>
        <label>
          Holiday
          <input name="name" required minLength={2} maxLength={120} />
        </label>
        <button type="submit" className="secondary" disabled={busy}>
          Add holiday
        </button>
      </form>
      <ErrorLine>{error}</ErrorLine>
    </details>
  )
}
