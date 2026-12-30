import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api, type Group } from '../api'
import { LevelInputs, PlanInputs, ServicesInput, WindowInputs } from '../ChangeInputs'
import { boardName, CHANGE_TYPE_LABEL, fromLocalInput, LEVEL_LABEL, readServices, type Change, type ChangeSetup, type ChangeType } from '../changes'
import { CustomInputs } from '../FieldInputs'
import { readCustom, useFields } from '../fields'
import { Notice, RecordHeader } from '../Record'
import { AssignmentInputs, ErrorLine, Loading, readAssignment, useRun } from '../RecordParts'

/** Raises a change, on its own or for a record (/changes/new?for=PRB0001001). */
export default function NewChange() {
  const [params] = useSearchParams()
  const record = (params.get('for') ?? '').toUpperCase()
  const recordPath = `${record.startsWith('PRB') ? '/problems' : '/tickets'}/${encodeURIComponent(record)}`
  const navigate = useNavigate()
  const [setup, setSetup] = useState<ChangeSetup | null>(null)
  const [groups, setGroups] = useState<Group[]>([])
  const [source, setSource] = useState<{ title: string } | null>(null)
  const [missing, setMissing] = useState(false)
  const [type, setType] = useState<ChangeType>('normal')
  const [templateId, setTemplateId] = useState('')
  const rules = useFields('changes', 'new')
  const { busy, error, run } = useRun(() => {}, 'Could not raise the change')

  useEffect(() => {
    api<ChangeSetup>('/change-setup').then(setSetup).catch(() => setSetup(null))
    api<Group[]>('/groups').then(setGroups).catch(() => setGroups([]))
  }, [])
  useEffect(() => {
    if (record)
      api<{ title: string }>(recordPath)
        .then(setSource)
        .catch(() => setMissing(true))
  }, [record, recordPath])

  const templates = setup?.templates.filter((t) => t.approved) ?? []
  const template = type === 'standard' ? templates.find((t) => t.id === templateId) : undefined
  const board = boardName(setup, groups, type)
  const back = record ? { to: recordPath, label: record } : { to: '/changes', label: 'Changes' }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    // A hidden field has no input: leave it out of the request.
    const text = (k: string) => (form.has(k) ? String(form.get(k)).trim() : undefined)
    void run(async () => {
      const created = await api<Change>('/changes', {
        body: {
          type,
          templateId: template?.id,
          title: text('title'),
          description: text('description'),
          risk: text('risk'),
          impact: text('impact'),
          implementationPlan: text('implementationPlan'),
          backoutPlan: text('backoutPlan'),
          testPlan: text('testPlan'),
          services: readServices(form.get('services')),
          plannedStart: fromLocalInput(form.get('plannedStart')),
          plannedEnd: fromLocalInput(form.get('plannedEnd')),
          ...readAssignment(form),
          ...(source && { links: [record] }),
          custom: readCustom(form, rules.custom),
        },
      })
      navigate(`/changes/${created.number}`)
    })
  }

  if (record && !source) return missing ? <ErrorLine>{`No record ${record} you can open.`}</ErrorLine> : <Loading />
  // Inputs a template fills start again when another is chosen.
  const key = template?.id ?? 'own'
  return (
    <section className="narrow">
      <RecordHeader back={back} title="New change" meta={source ? `It will be linked to ${record}.` : 'Planned work on a live service.'} />
      <form className="form" onSubmit={submit}>
        <fieldset className="choice-row">
          <legend>Type</legend>
          {(Object.keys(CHANGE_TYPE_LABEL) as ChangeType[]).map((t) => (
            <label key={t} className="check">
              <input type="radio" name="type" value={t} checked={type === t} onChange={() => setType(t)} disabled={t === 'standard' && !templates.length} />
              {CHANGE_TYPE_LABEL[t]}
            </label>
          ))}
        </fieldset>
        <p className="muted small">
          {type === 'standard'
            ? 'Routine work that follows an approved template. Nobody has to approve it again.'
            : board
              ? `${board} approves it before it is scheduled.`
              : 'No approval board is set, so it is approved automatically.'}
          {setup && !templates.length && ' Standard changes need an approved template, and there are none yet.'}
        </p>
        {type === 'standard' && (
          <label>
            Template
            <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} required>
              <option value="">Choose a template</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Title
          <input name="title" required minLength={3} maxLength={200} key={key} defaultValue={template?.name ?? source?.title} placeholder="Replace the mail server’s disks" />
        </label>
        {rules.show('description') && (
          <label>
            What is changing, and why?
            <textarea name="description" rows={4} maxLength={20000} required={rules.required('description')} key={key} defaultValue={template?.description} />
          </label>
        )}
        {rules.show('services') && <ServicesInput key={`services:${key}`} value={template?.services} known={setup?.services ?? []} required={rules.required('services')} />}
        <div className="form-row">
          <WindowInputs />
        </div>
        {type !== 'standard' && (
          <>
            <div className="form-row">
              <LevelInputs />
            </div>
            <PlanInputs show={rules.show} required={rules.required} />
          </>
        )}
        {template && (
          <div className="template-plan">
            <p className="muted small">
              From the template: {LEVEL_LABEL[template.risk].toLowerCase()} risk, {LEVEL_LABEL[template.impact].toLowerCase()} impact.
            </p>
            <h2>Implementation plan</h2>
            <p className="prewrap">{template.implementationPlan}</p>
            <h2>Backout plan</h2>
            <p className="prewrap">{template.backoutPlan}</p>
          </div>
        )}
        <div className="form-row">
          <AssignmentInputs
            work="changes"
            key={`who:${key}`}
            group={template?.assignedGroupId ? { id: template.assignedGroupId, name: template.groupName ?? '' } : null}
            show={rules.show}
            required={rules.required}
          />
        </div>
        <CustomInputs fields={rules.custom} required={rules.required} />
        <Notice error={error} />
        <div className="actions">
          <Link className="button secondary" to={back.to}>
            Cancel
          </Link>
          <button type="submit" disabled={busy}>
            {busy ? 'Raising…' : 'Raise change'}
          </button>
        </div>
      </form>
    </section>
  )
}
