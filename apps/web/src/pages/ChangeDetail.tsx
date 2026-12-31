import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { api, ApiError, can, formatDate, type Activity, type ApprovalChain, type User } from '../api'
import { LevelInputs, PlanInputs, ServicesInput, WindowInputs } from '../ChangeInputs'
import {
  CHANGE_STATUS_LABEL,
  CHANGE_TYPE_LABEL,
  ChangeState,
  fromLocalInput,
  LEVEL_LABEL,
  OUTCOME_LABEL,
  readServices,
  type Change,
  type ChangeOutcome,
  type ChangeSetup,
  type ChangeStatus,
} from '../changes'
import { CustomFacts, CustomInputs } from '../FieldInputs'
import { readCustom, useFields } from '../fields'
import { LinkedAssets } from '../LinkedAssets'
import { recordVisit } from '../nav/navStore'
import { problemState } from '../problems'
import { AssignmentInputs, describeEdit, ErrorLine, History, LinkedRecords, Loading, readAssignment, StatusActions, useRun } from '../RecordParts'
import { Approval, Fact } from './TicketDetail'
import { RecordHeader } from '../Record'
import { useUnsaved, useWrite, type Unsaved } from '../unsaved'

const MOVE_LABEL: Record<ChangeStatus, string> = {
  new: 'New',
  assess: 'Assess',
  authorize: 'Request approval',
  scheduled: 'Schedule',
  implement: 'Start work',
  review: 'Finish work',
  closed: 'Close change',
  cancelled: 'Cancel change',
}

/** One change: its plan and window, who approves it, what it clashes with, and its history. */
export default function ChangeDetail({ me }: { me: User }) {
  const { ref = '' } = useParams()
  const [change, setChange] = useState<Change | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [chain, setChain] = useState<ApprovalChain | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const rules = useFields('changes', change?.status)
  const unsaved = useUnsaved(change?.id, change?.updatedAt, reload)

  useEffect(() => {
    let current = true
    const path = `/changes/${encodeURIComponent(ref)}`
    Promise.all([api<Change>(path), api<Activity[]>(`${path}/activity`), api<ApprovalChain>(`${path}/approvals`)])
      .then(([c, a, steps]) => {
        if (!current) return
        setError('')
        setChange(c)
        setActivity(a)
        setChain(steps)
      })
      .catch((e) => current && setError(e instanceof ApiError && e.status !== 500 ? 'Change not found' : 'Could not load the change'))
    return () => {
      current = false
    }
  }, [ref, version])
  useEffect(() => {
    if (change) recordVisit({ path: `/changes/${change.number}`, label: change.title, meta: change.number })
  }, [change])

  const back = can(me, 'changes', 'read') ? { to: '/changes', label: 'Changes' } : { to: '/approvals', label: 'Approvals' }
  if (error)
    return (
      <section>
        <ErrorLine>{error}</ErrorLine>
        <Link to={back.to}>{back.label}</Link>
      </section>
    )
  if (!change || (ref.toUpperCase() !== change.number && ref !== change.id)) return <Loading />
  const path = `/changes/${change.number}`
  const link = (record: string) => api(`${path}/links`, { body: { record } }).then(reload)
  const unlink = (record: { number: string }) => api(`${path}/links/${record.number}`, { method: 'DELETE' }).then(reload)

  return (
    <section className="detail">
      <RecordHeader
        back={{ to: back.to, label: back.label }}
        number={change.number}
        title={change.title}
        badges={
          <>
            <ChangeState status={change.status} />
            <span className="muted">{CHANGE_TYPE_LABEL[change.type]} change</span>
            <span className="muted">
              {LEVEL_LABEL[change.risk]} risk, {LEVEL_LABEL[change.impact].toLowerCase()} impact
            </span>
          </>
        }
      />

      <StatusActions<ChangeStatus>
        moves={change.allowedTransitions}
        primary={[...(change.status === 'new' ? (['assess'] as const) : []), 'authorize', 'scheduled', 'implement', 'review', 'closed']}
        label={(to) => (to === 'assess' && change.status !== 'new' ? 'Back to assess' : MOVE_LABEL[to])}
        prompt={(m) =>
          m.requires === 'result' ? 'What was done?' : m.requires === 'review' ? 'What did the review find?' : m.to === 'cancelled' ? 'Why is it cancelled?' : 'Why does the plan need another look?'
        }
        extra={(m) =>
          m.to === 'closed' ? (
            <label>
              How did it go?
              <select name="outcome" required defaultValue="">
                <option value="">Choose an outcome</option>
                {Object.entries(OUTCOME_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          ) : null
        }
        onMove={async (to, note, form) => {
          const early = to === 'implement' && change.plannedStart && new Date(change.plannedStart) > new Date()
          if (early && !window.confirm(`This change is planned from ${formatDate(change.plannedStart!)}. Start it now, before its window?`)) return
          await unsaved.saveFirst()
          await api(`${path}/transitions`, { body: { to, note, outcome: to === 'closed' ? form?.get('outcome') : undefined } })
          reload()
        }}
      />

      {change.missing.length > 0 && change.canEditPlan && <p className="callout">Before it can be {change.type === 'standard' ? 'scheduled' : 'approved'}, add its {change.missing.join(', ')}.</p>}
      {change.blackouts.map((b) => (
        <p key={b.id} className="callout">
          <strong>Blackout: {b.name}</strong>, {formatDate(b.startsAt)} to {formatDate(b.endsAt)}.{b.reason && ` ${b.reason}`}{' '}
          {change.overrideReason ? `Override reason: ${change.overrideReason}` : 'Scheduling it then needs an override reason.'}
        </p>
      ))}
      {change.conflicts.length > 0 && (
        <div className="callout">
          <strong>Another change affects the same service at the same time</strong>
          <ul className="conflicts">
            {change.conflicts.map((c) => (
              <li key={c.id}>
                <Link to={`/changes/${c.number}`}>{c.number}</Link> {c.title}: {c.services.join(', ')}, {formatDate(c.plannedStart)} to {formatDate(c.plannedEnd)}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="detail-grid">
        <article>
          {chain && chain.steps.length > 0 && <Approval path={path} active={change.status === 'authorize'} chain={chain} onDecided={reload} />}
          {change.closeNote && (
            <p className={change.outcome === 'successful' ? 'callout ok' : 'callout'}>
              <strong>{change.outcome ? OUTCOME_LABEL[change.outcome] : 'Cancelled'}:</strong> {change.closeNote}
            </p>
          )}
          <dl className="facts plan-facts">
            <Fact label="Planned for" value={change.plannedStart && change.plannedEnd ? `${formatDate(change.plannedStart)} to ${formatDate(change.plannedEnd)}` : 'Not planned yet'} />
            {rules.show('services') && <Fact label="Affected services" value={change.services.join(', ') || 'None named'} />}
            {change.template && <Fact label="Template" value={change.template.name} />}
          </dl>
          {rules.show('description') && <Text title="Description" text={change.description} empty="No description." />}
          {rules.show('implementation_plan') && <Text title="Implementation plan" text={change.implementationPlan} empty="Not written yet." />}
          {rules.show('backout_plan') && <Text title="Backout plan" text={change.backoutPlan} empty="Not written yet." />}
          {rules.show('test_plan') && <Text title="Test plan" text={change.testPlan} empty="None." />}
          <History activity={activity} describe={describe} />
        </article>
        <aside>
          {change.canEdit ? (
            <EditPanel key={unsaved.key} change={change} unsaved={unsaved} onChanged={reload} />
          ) : (
            <>
              <dl className="facts">
                {rules.show('group') && <Fact label="Assignment group" value={change.group?.name} />}
                {rules.show('assignee') && <Fact label="Assigned to" value={change.assignee?.name} />}
              </dl>
              <CustomFacts fields={rules.custom} values={change.custom} />
            </>
          )}
          <dl className="facts">
            <Fact label="Raised by" value={change.createdBy.name} />
            <Fact label="Opened" value={formatDate(change.createdAt)} />
            {change.startedAt && <Fact label="Work started" value={formatDate(change.startedAt)} />}
            {change.finishedAt && <Fact label="Work finished" value={formatDate(change.finishedAt)} />}
            {change.closedAt && <Fact label={change.status === 'cancelled' ? 'Cancelled' : 'Closed'} value={formatDate(change.closedAt)} />}
          </dl>
        </aside>
      </div>

      {can(me, 'assets', 'read') && <LinkedAssets record={change.number} />}
      <LinkedRecords
        id="change-tickets-title"
        title="Incidents and requests"
        items={change.tickets}
        to={(t) => `/tickets/${t.number}`}
        empty="None linked."
        addLabel="Link ticket"
        numberHint="INC0001001"
        onAdd={change.canLink ? link : undefined}
        onRemove={change.canLink ? unlink : undefined}
      />
      {can(me, 'problems', 'read') && (
        <LinkedRecords
          id="change-problems-title"
          title="Problems"
          items={change.problems}
          to={(p) => `/problems/${p.number}`}
          state={problemState}
          empty="None linked."
          addLabel="Link problem"
          numberHint="PRB0001001"
          onAdd={change.canLink ? link : undefined}
          onRemove={change.canLink ? unlink : undefined}
        />
      )}
    </section>
  )
}

function Text({ title, text, empty }: { title: string; text: string; empty: string }) {
  return (
    <>
      <h2>{title}</h2>
      {text ? <p className="prewrap">{text}</p> : <p className="muted">{empty}</p>}
    </>
  )
}

/** The plan can be edited until a board is asked; who does the work, until it's closed. */
function EditPanel({ change, unsaved, onChanged }: { change: Change; unsaved: Unsaved; onChanged: () => void }) {
  const rules = useFields('changes', change.status)
  const [services, setServices] = useState<string[]>([])
  const { busy, error, run } = useRun(onChanged)
  const plan = change.canEditPlan
  const fixed = change.type === 'standard'
  useEffect(() => {
    if (plan)
      api<ChangeSetup>('/change-setup')
        .then((s) => setServices(s.services))
        .catch(() => setServices([]))
  }, [plan])

  async function write(from: HTMLFormElement) {
    const form = new FormData(from)
    // Only what the form holds: a hidden field isn't cleared, and a fixed plan isn't sent.
    const text = (k: string) => (form.has(k) ? String(form.get(k)).trim() : undefined)
    const body = {
      ...(plan && {
        title: text('title'),
        type: fixed ? undefined : text('type'),
        description: text('description'),
        risk: text('risk'),
        impact: text('impact'),
        implementationPlan: text('implementationPlan'),
        backoutPlan: text('backoutPlan'),
        testPlan: text('testPlan'),
        services: form.has('services') ? readServices(form.get('services')) : undefined,
        plannedStart: fromLocalInput(form.get('plannedStart')),
        plannedEnd: fromLocalInput(form.get('plannedEnd')),
        overrideReason: text('overrideReason'),
      }),
      ...readAssignment(form),
      custom: readCustom(form, rules.custom),
    }
    await api(`/changes/${change.number}`, { method: 'PATCH', body })
    unsaved.clear()
  }
  useWrite(unsaved, write)
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    void run(() => write(form))
  }

  return (
    <form className="edit" onSubmit={save} onChange={(e) => unsaved.mark(e.currentTarget)}>
      {plan ? (
        <>
          <label>
            Title
            <input name="title" required minLength={3} maxLength={200} defaultValue={change.title} />
          </label>
          {!fixed && (
            <label>
              Type
              <select name="type" defaultValue={change.type}>
                <option value="normal">Normal</option>
                <option value="emergency">Emergency</option>
              </select>
            </label>
          )}
          <WindowInputs start={change.plannedStart} end={change.plannedEnd} />
          {(change.blackouts.length > 0 || change.overrideReason) && (
            <label>
              Blackout override reason
              <textarea name="overrideReason" rows={2} maxLength={2000} defaultValue={change.overrideReason ?? ''} />
            </label>
          )}
          {rules.show('services') && <ServicesInput value={change.services} known={services} required={rules.required('services')} />}
          {rules.show('description') && (
            <label>
              Description
              <textarea name="description" rows={3} maxLength={20000} defaultValue={change.description} required={rules.required('description')} />
            </label>
          )}
          {!fixed && (
            <>
              <LevelInputs risk={change.risk} impact={change.impact} />
              <PlanInputs values={change} show={rules.show} required={rules.required} />
            </>
          )}
          {fixed && <p className="muted small">Its plan comes from the template.</p>}
        </>
      ) : (
        <p className="muted small">Its plan is what was sent for approval. Take it back to Assess to change it.</p>
      )}
      <AssignmentInputs work="changes" group={change.group} assignee={change.assignee} show={rules.show} required={rules.required} />
      <CustomInputs fields={rules.custom} values={change.custom} required={rules.required} />
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}

const LABELS = {
  title: 'title',
  description: 'description',
  type: 'type',
  risk: 'risk',
  impact: 'impact',
  implementationPlan: 'implementation plan',
  backoutPlan: 'backout plan',
  testPlan: 'test plan',
  services: 'affected services',
  plannedStart: 'planned start',
  plannedEnd: 'planned end',
  overrideReason: 'blackout override reason',
  group: 'group',
  assignee: 'assignee',
}

function describe(a: Activity): string {
  const c = { ...a.changes }
  const quoted = (value: unknown) => (value ? `: “${String(value)}”` : '')
  if (a.action === 'created') return `raised the change${c.template ? ` from the template ${String(c.template.to)}` : ''}${c.group ? ` for ${String(c.group.to)}` : ''}`
  if (a.action === 'linked') return `linked ${String(c.record?.to)}`
  if (a.action === 'unlinked') return `unlinked ${String(c.record?.from)}`
  if (a.action === 'asset_linked') return `linked asset ${String(c.asset?.to)}`
  if (a.action === 'asset_unlinked') return `unlinked asset ${String(c.asset?.from)}`
  if (a.action === 'auto_approved') return 'approved it automatically: no approval board is set'
  if (a.action === 'approval_requested') return `asked ${String(c.board?.to)} to approve it (${((c.approvers?.to ?? []) as string[]).join(', ')})`
  if (a.action === 'approved' || a.action === 'rejected') return `${a.action} it${quoted(c.comment?.to)}`
  if (a.action === 'status_changed' && c.status) {
    const outcome = c.outcome ? ` (${OUTCOME_LABEL[c.outcome.to as ChangeOutcome].toLowerCase()})` : ''
    return `changed status from ${CHANGE_STATUS_LABEL[c.status.from as ChangeStatus]} to ${CHANGE_STATUS_LABEL[c.status.to as ChangeStatus]}${outcome}${quoted(c.reason?.to ?? c.result?.to ?? c.review?.to ?? c.note?.to)}`
  }
  for (const key of ['plannedStart', 'plannedEnd'])
    if (c[key]) c[key] = { from: c[key].from ? formatDate(String(c[key].from)) : null, to: c[key].to ? formatDate(String(c[key].to)) : null }
  return describeEdit({ ...a, changes: c }, LABELS, ['description', 'implementationPlan', 'backoutPlan', 'testPlan', 'overrideReason'])
}
