import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, ApiError, can, formatMinutes, PRIORITY_LABEL, SLA_STATES, TYPE_LABEL, type Page, type Priority, type SlaDefinition, type TicketSla, type TicketType, type User } from '../api'
import { ListTable } from '../ListTable'
import { Notice, RecordHeader } from '../Record'
import { readCustom, useFields } from '../fields'
import { CustomInputs } from '../FieldInputs'
import { CompaniesField, readCompanies } from '../CustomerInputs'
import { ticketSlaColumns } from '../sla'

interface Calendar {
  id: string
  name: string
  timeZone: string
}

type Unit = 'minutes' | 'hours'

/** A target in minutes, entered as minutes or hours. */
function TargetInput({ label, name, minutes, disabled }: { label: string; name: string; minutes?: number; disabled: boolean }) {
  const initialUnit: Unit = minutes && minutes % 60 === 0 ? 'hours' : 'minutes'
  const [unit, setUnit] = useState<Unit>(initialUnit)
  const [value, setValue] = useState(minutes ? String(initialUnit === 'hours' ? minutes / 60 : minutes) : '')
  const total = Math.round(Number(value) * (unit === 'hours' ? 60 : 1))
  return (
    <label>
      {label}
      <span className="target-input">
        <input type="number" min={unit === 'hours' ? 0.25 : 1} step={unit === 'hours' ? 0.25 : 1} required value={value} onChange={(e) => setValue(e.target.value)} disabled={disabled} />
        <select aria-label={`${label} unit`} value={unit} onChange={(e) => setUnit(e.target.value as Unit)} disabled={disabled}>
          <option value="minutes">minutes</option>
          <option value="hours">hours</option>
        </select>
      </span>
      <input type="hidden" name={name} value={Number.isFinite(total) ? total : ''} />
    </label>
  )
}

/** One SLA definition: the targets for a priority and ticket type, and the clocks it started. */
export default function SlaForm({ me }: { me: User }) {
  const { id } = useParams()
  const isNew = !id
  const navigate = useNavigate()
  const writable = isNew ? can(me, 'slas', 'create') : can(me, 'slas', 'write')
  const [definition, setDefinition] = useState<SlaDefinition | null>(null)
  const [calendars, setCalendars] = useState<Calendar[]>([])
  const [clocks, setClocks] = useState<Page<TicketSla> | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const rules = useFields('slas')
  const seesCompanies = can(me, 'companies', 'read')

  useEffect(() => {
    api<Calendar[]>('/business-calendars').then(setCalendars).catch(() => {})
    if (!id) return
    api<SlaDefinition>(`/sla-definitions/${id}`)
      .then(setDefinition)
      .catch(() => setError('No such SLA definition.'))
    api<Page<TicketSla>>(`/ticket-slas?definition=${id}&state=${SLA_STATES.join(',')}&pageSize=10`)
      .then(setClocks)
      .catch(() => {})
  }, [id])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim()
    const body = {
      name: text('name'),
      ...(rules.show('description') && { description: text('description') }),
      custom: readCustom(form, rules.custom),
      ticketType: (text('ticketType') || null) as TicketType | null,
      priority: text('priority') as Priority,
      responseMinutes: Number(text('responseMinutes')),
      resolutionMinutes: Number(text('resolutionMinutes')),
      calendarId: text('calendarId') || null,
      warnAtPercent: Number(text('warnAtPercent')),
      active: form.has('active'),
    }
    if (body.resolutionMinutes < body.responseMinutes) return setError('Resolution can’t be due before the first response.')
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const companies = seesCompanies ? await readCompanies(form) : undefined
      if (isNew) {
        const created = await api<SlaDefinition>('/sla-definitions', { body: { ...body, companies } })
        navigate(`/slas/${created.id}`, { replace: true })
      } else {
        setDefinition(await api<SlaDefinition>(`/sla-definitions/${id}`, { method: 'PATCH', body: { ...body, companies } }))
        setNotice('Saved. New tickets get these targets; tickets already open keep theirs.')
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the definition')
    } finally {
      setBusy(false)
    }
  }

  if (!isNew && !definition) {
    return (
      <section className="narrow">
        <RecordHeader back={{ to: '/slas', label: 'SLA definitions' }} title="SLA definition" />
        {error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>}
      </section>
    )
  }

  const d = definition
  return (
    <section>
      <RecordHeader
        back={{ to: '/slas', label: 'SLA definitions' }}
        title={isNew ? 'New SLA definition' : d!.name}
        meta={d ? `First response ${formatMinutes(d.responseMinutes)}, resolution ${formatMinutes(d.resolutionMinutes)}` : undefined}
        related={[
          ...(d ? [{ to: `/ticket-slas?definition=${d.id}`, label: 'Running clocks on it' }] : []),
          { to: '/ticket-slas', label: 'Ticket SLAs' },
        ]}
      />
      <div className="record-grid">
        <form className="form" onSubmit={submit} key={`${d?.id ?? 'new'}:${d?.updatedAt ?? ''}:${calendars.length}`}>
          <label>
            Name
            <input name="name" required maxLength={120} defaultValue={d?.name} disabled={!writable} placeholder="P2 service requests" />
          </label>
          {rules.show('description') && (
            <label>
              Description
              <textarea name="description" rows={2} maxLength={2000} defaultValue={d?.description} disabled={!writable} required={rules.required('description')} />
            </label>
          )}
          <div className="form-row">
            <label>
              Ticket type
              <select name="ticketType" defaultValue={d?.ticketType ?? ''} disabled={!writable}>
                <option value="">Both</option>
                <option value="incident">{TYPE_LABEL.incident}</option>
                <option value="service_request">{TYPE_LABEL.service_request}</option>
              </select>
            </label>
            <label>
              Priority
              <select name="priority" defaultValue={d?.priority ?? 'P3'} disabled={!writable}>
                {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-row">
            <TargetInput label="First response within" name="responseMinutes" minutes={d?.responseMinutes} disabled={!writable} />
            <TargetInput label="Resolution within" name="resolutionMinutes" minutes={d?.resolutionMinutes} disabled={!writable} />
          </div>
          <div className="form-row">
            <label>
              Counted in
              <select name="calendarId" defaultValue={d?.calendarId ?? ''} disabled={!writable}>
                <option value="">Around the clock</option>
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Warn at (% of the target)
              <input name="warnAtPercent" type="number" min={1} max={99} required defaultValue={d?.warnAtPercent ?? 80} disabled={!writable} />
              <span className="hint">The group’s manager hears when a ticket gets this far.</span>
            </label>
          </div>
          {seesCompanies && (
            <CompaniesField
              label="Only for some companies"
              hint="Leave it empty for every ticket. A company’s own definition wins over the one for everyone."
              companies={d?.companies ?? []}
              disabled={!writable}
            />
          )}
          <CustomInputs fields={rules.custom} values={d?.custom} required={rules.required} disabled={!writable} />
          <label className="check">
            <input type="checkbox" name="active" defaultChecked={d?.active ?? true} disabled={!writable} />
            Active: new tickets of this priority and type start on it
          </label>
          <Notice error={error} notice={notice} />
          {writable && (
            <div className="actions">
              <button type="submit" disabled={busy}>
                {isNew ? 'Create definition' : 'Save changes'}
              </button>
            </div>
          )}
        </form>
        {d && (
          <aside className="record-side">
            <article className="panel">
              <h2>How it applies</h2>
              <p className="muted small">
                {d.ticketType ? `${TYPE_LABEL[d.ticketType]}s` : 'Incidents and service requests'} at {d.priority}
                {d.forCompanies > 0 && ` for ${d.companies.length ? d.companies.map((c) => c.name).join(', ') : `${d.forCompanies} chosen ${d.forCompanies === 1 ? 'company' : 'companies'}, while the CRM is on,`}`} start on it, unless a
                definition for their own type{d.forCompanies ? '' : ' or company'} covers them. Changing it affects new tickets only.
              </p>
            </article>
          </aside>
        )}
      </div>

      {d && (
        <section className="related-list" aria-labelledby="clocks-title">
          <div className="related-list-head">
            <h2 id="clocks-title">Ticket SLAs on this definition</h2>
            {clocks && clocks.total > clocks.items.length && <Link to={`/ticket-slas?definition=${d.id}&state=${SLA_STATES.join(',')}`}>All {clocks.total}</Link>}
          </div>
          {!clocks && <p className="muted">Loading…</p>}
          {clocks && clocks.items.length === 0 && <p className="muted">No ticket has started on it yet.</p>}
          {clocks && clocks.items.length > 0 && <ListTable list="sla-definition-clocks" columns={ticketSlaColumns(true)} rows={clocks.items} rowKey={(s) => s.id} me={me} />}
        </section>
      )}
    </section>
  )
}
