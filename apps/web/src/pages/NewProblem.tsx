import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api, PRIORITY_LABEL, type Ticket } from '../api'
import { CustomInputs } from '../FieldInputs'
import { readCustom, useFields } from '../fields'
import type { Problem } from '../problems'
import { Notice, RecordHeader } from '../Record'
import { AssignmentInputs, ErrorLine, Loading, PrioritySelect, readAssignment, useRun } from '../RecordParts'

/** Raises a problem, on its own or from an incident (/problems/new?incident=INC0001001). */
export default function NewProblem() {
  const [params] = useSearchParams()
  const from = params.get('incident') ?? ''
  const navigate = useNavigate()
  const [incident, setIncident] = useState<Ticket | null>(null)
  const [missing, setMissing] = useState(false)
  const rules = useFields('problems', 'new')
  const { busy, error, run } = useRun(() => {}, 'Could not raise the problem')

  useEffect(() => {
    if (from)
      api<Ticket>(`/tickets/${encodeURIComponent(from)}`)
        .then(setIncident)
        .catch(() => setMissing(true))
  }, [from])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim()
    void run(async () => {
      const created = await api<Problem>('/problems', {
        body: {
          title: text('title'),
          description: text('description'),
          priority: text('priority'),
          ...readAssignment(form),
          ...(incident && { incidents: [incident.number] }),
          custom: readCustom(form, rules.custom),
        },
      })
      navigate(`/problems/${created.number}`)
    })
  }

  if (from && !incident) return missing ? <ErrorLine>{`No incident ${from} you can open.`}</ErrorLine> : <Loading />
  return (
    <section className="narrow">
      <RecordHeader
        back={incident ? { to: `/tickets/${incident.number}`, label: incident.number } : { to: '/problems', label: 'Problems' }}
        title="New problem"
        meta={incident ? `${incident.number} will be linked to it. Link other incidents with the same cause from the problem’s page.` : 'The cause behind one or more incidents.'}
      />
      <form className="form" onSubmit={submit}>
        <label>
          Title
          <input name="title" required minLength={3} maxLength={200} defaultValue={incident?.title} placeholder="Mail server runs out of memory" />
        </label>
        {rules.show('description') && (
          <label>
            What is happening?
            <textarea name="description" rows={5} maxLength={20000} required={rules.required('description')} defaultValue={incident?.description} />
          </label>
        )}
        <PrioritySelect value={incident?.priority ?? 'P3'} labels={PRIORITY_LABEL} />
        <div className="form-row">
          <AssignmentInputs work="problems" group={incident?.group} show={rules.show} required={rules.required} />
        </div>
        <CustomInputs fields={rules.custom} required={rules.required} />
        <Notice error={error} />
        <div className="actions">
          <Link className="button secondary" to={incident ? `/tickets/${incident.number}` : '/problems'}>
            Cancel
          </Link>
          <button type="submit" disabled={busy}>
            {busy ? 'Raising…' : 'Raise problem'}
          </button>
        </div>
      </form>
    </section>
  )
}
