import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { api, ApiError, can, formatDate, KB_STATUS_LABEL, PRIORITY_LABEL, type Activity, type KbStatus, type User } from '../api'
import { CustomFacts, CustomInputs } from '../FieldInputs'
import { readCustom, useFields } from '../fields'
import { LinkedAssets } from '../LinkedAssets'
import { LinkedChanges } from '../LinkedChanges'
import { recordVisit } from '../nav/navStore'
import { PROBLEM_STATUS_LABEL, ProblemState, type Problem, type ProblemStatus } from '../problems'
import { AssignmentInputs, describeEdit, ErrorLine, History, LinkedRecords, Loading, PrioritySelect, readAssignment, StatusActions, useRun } from '../RecordParts'
import { Fact } from './TicketDetail'
import { RecordHeader } from '../Record'
import { useUnsaved, useWrite, type Unsaved } from '../unsaved'

const MOVE_LABEL: Record<ProblemStatus, string> = { new: 'New', investigating: 'Investigate', known_error: 'Mark as known error', resolved: 'Resolve', closed: 'Close problem' }
const PROMPT = { workaround: 'What gets people going again until it’s fixed?', resolution: 'How was it fixed?', reason: 'Why does it need another look?' }

/** One problem: its cause and workaround, the incidents it explains, and its history. */
export default function ProblemDetail({ user }: { user: User }) {
  const { ref = '' } = useParams()
  const [problem, setProblem] = useState<Problem | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [error, setError] = useState('')
  const [results, setResults] = useState<Problem['incidentResults'] | null>(null)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const rules = useFields('problems', problem?.status)
  const unsaved = useUnsaved(problem?.id, problem?.updatedAt, reload)

  useEffect(() => {
    let current = true
    const path = `/problems/${encodeURIComponent(ref)}`
    Promise.all([api<Problem>(path), api<Activity[]>(`${path}/activity`)])
      .then(([p, a]) => {
        if (!current) return
        setError('')
        setProblem(p)
        setActivity(a)
      })
      .catch((e) => current && setError(e instanceof ApiError && e.status !== 500 ? 'Problem not found' : 'Could not load the problem'))
    return () => {
      current = false
    }
  }, [ref, version])
  useEffect(() => {
    if (problem) recordVisit({ path: `/problems/${problem.number}`, label: problem.title, meta: problem.number })
  }, [problem])

  if (error)
    return (
      <section>
        <ErrorLine>{error}</ErrorLine>
        <Link to="/problems">Back to problems</Link>
      </section>
    )
  if (!problem || (ref.toUpperCase() !== problem.number && ref !== problem.id)) return <Loading />
  const path = `/problems/${problem.number}`

  return (
    <section className="detail">
      <RecordHeader
        back={{ to: '/problems', label: 'Problems' }}
        number={problem.number}
        title={problem.title}
        badges={
          <>
            <span className={`prio ${problem.priority}`}>{problem.priority}</span>
            <ProblemState status={problem.status} />
            <span className="muted">Problem</span>
          </>
        }
      />

      <StatusActions<ProblemStatus>
        moves={problem.allowedTransitions}
        primary={['resolved', 'closed']}
        label={(to) => (to === 'investigating' && problem.status !== 'new' ? 'Back to investigating' : MOVE_LABEL[to])}
        prompt={(m) => PROMPT[m.requires as keyof typeof PROMPT]}
        extra={(m) =>
          m.to === 'resolved' && problem.openIncidents > 0 && can(user, 'incidents', 'write') ? (
            <label className="check">
              <input type="checkbox" name="resolveIncidents" defaultChecked /> Also resolve its {problem.openIncidents === 1 ? 'open incident' : `${problem.openIncidents} open incidents`} with this note, and tell
              the requesters
            </label>
          ) : null
        }
        onMove={async (to, note, form) => {
          await unsaved.saveFirst()
          const done = await api<Problem>(`${path}/transitions`, { body: { to, note, resolveIncidents: !!form?.get('resolveIncidents') } })
          setResults(done.incidentResults ?? null)
          reload()
        }}
      />
      {results && (
        <div className={results.left.length ? 'callout' : 'callout ok'} role="status">
          {results.resolved.length > 0 && <p>Resolved with it: {results.resolved.join(', ')}.</p>}
          {results.left.map((l) => (
            <p key={l.number}>
              <Link to={`/tickets/${l.number}`}>{l.number}</Link> is still open. {l.reason}
            </p>
          ))}
        </div>
      )}

      <div className="detail-grid">
        <article>
          {problem.resolutionNote && (
            <p className="callout ok">
              <strong>Resolution:</strong> {problem.resolutionNote}
            </p>
          )}
          {rules.show('description') && (
            <>
              <h2>Description</h2>
              {problem.description ? <p className="prewrap">{problem.description}</p> : <p className="muted">No description.</p>}
            </>
          )}
          {rules.show('root_cause') && (
            <>
              <h2>Root cause</h2>
              {problem.rootCause ? <p className="prewrap">{problem.rootCause}</p> : <p className="muted">Not known yet.</p>}
            </>
          )}
          {rules.show('workaround') && (
            <>
              <h2>Workaround</h2>
              {problem.workaround ? <p className="prewrap">{problem.workaround}</p> : <p className="muted">None yet. Marking it as a known error asks for one and drafts an article from it.</p>}
            </>
          )}
          {problem.article && (
            <p>
              Article: <Link to={`/kb/${problem.article.slug}`}>{problem.article.title}</Link>
              {problem.article.status !== 'published' && <span className="muted"> ({KB_STATUS_LABEL[problem.article.status as KbStatus]}: edit and publish it for everyone)</span>}
            </p>
          )}
          <History activity={activity} describe={describe} />
        </article>
        <aside>
          {problem.canEdit ? (
            <EditPanel key={unsaved.key} problem={problem} unsaved={unsaved} onChanged={reload} />
          ) : (
            <>
              <dl className="facts">
                {rules.show('group') && <Fact label="Assignment group" value={problem.group?.name} />}
                {rules.show('assignee') && <Fact label="Assigned to" value={problem.assignee?.name} />}
              </dl>
              <CustomFacts fields={rules.custom} values={problem.custom} />
            </>
          )}
          <dl className="facts">
            <Fact label="Raised by" value={problem.createdBy.name} />
            <Fact label="Opened" value={formatDate(problem.createdAt)} />
            {problem.resolvedAt && <Fact label="Resolved" value={formatDate(problem.resolvedAt)} />}
            {problem.closedAt && <Fact label="Closed" value={formatDate(problem.closedAt)} />}
          </dl>
        </aside>
      </div>

      <LinkedRecords
        id="incidents-title"
        title="Incidents"
        items={problem.incidents}
        to={(t) => `/tickets/${t.number}`}
        empty="None linked yet. Link each incident this problem explains."
        addLabel="Link incident"
        numberHint="INC0001001"
        onAdd={problem.canEdit ? (incident) => api(`${path}/incidents`, { body: { incident } }).then(reload) : undefined}
        onRemove={problem.canEdit ? (t) => api(`${path}/incidents/${t.number}`, { method: 'DELETE' }).then(reload) : undefined}
      />

      {can(user, 'changes', 'read') && <LinkedChanges record={problem.number} user={user} />}
      {can(user, 'assets', 'read') && <LinkedAssets record={problem.number} />}
    </section>
  )
}

function EditPanel({ problem, unsaved, onChanged }: { problem: Problem; unsaved: Unsaved; onChanged: () => void }) {
  const rules = useFields('problems', problem.status)
  const { busy, error, run } = useRun(onChanged)
  async function write(from: HTMLFormElement) {
    const form = new FormData(from)
    const text = (k: string) => String(form.get(k) ?? '').trim()
    // A hidden field has no input: leave it out rather than clear it.
    const body = {
      title: text('title'),
      ...(rules.show('description') && { description: text('description') }),
      ...(rules.show('root_cause') && { rootCause: text('rootCause') }),
      ...(rules.show('workaround') && { workaround: text('workaround') }),
      priority: text('priority'),
      ...readAssignment(form),
      custom: readCustom(form, rules.custom),
    }
    await api(`/problems/${problem.number}`, { method: 'PATCH', body })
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
      <label>
        Title
        <input name="title" required minLength={3} maxLength={200} defaultValue={problem.title} />
      </label>
      {rules.show('description') && (
        <label>
          Description
          <textarea name="description" rows={3} maxLength={20000} defaultValue={problem.description} required={rules.required('description')} />
        </label>
      )}
      {rules.show('root_cause') && (
        <label>
          Root cause
          <textarea name="rootCause" rows={3} maxLength={20000} defaultValue={problem.rootCause} required={rules.required('root_cause')} />
        </label>
      )}
      {rules.show('workaround') && (
        <label>
          Workaround
          <textarea name="workaround" rows={3} maxLength={20000} defaultValue={problem.workaround} required={rules.required('workaround') || problem.status === 'known_error'} />
        </label>
      )}
      <PrioritySelect value={problem.priority} labels={PRIORITY_LABEL} />
      <AssignmentInputs work="problems" group={problem.group} assignee={problem.assignee} show={rules.show} required={rules.required} />
      <CustomInputs fields={rules.custom} values={problem.custom} required={rules.required} />
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}

const LABELS = { title: 'title', description: 'description', rootCause: 'root cause', workaround: 'workaround', priority: 'priority', group: 'group', assignee: 'assignee' }

function describe(a: Activity): string {
  const c = a.changes ?? {}
  if (a.action === 'created') return `raised the problem${c.group ? ` for ${String(c.group.to)}` : ''}${c.assignee ? `, assigned to ${String(c.assignee.to)}` : ''}`
  if (a.action === 'incident_linked') return `linked ${String(c.incident?.to)}`
  if (a.action === 'incident_unlinked') return `unlinked ${String(c.incident?.from)}`
  if (a.action === 'article_added') return `drafted the article “${String(c.article?.to)}” from the workaround`
  if (a.action === 'status_changed' && c.status) {
    const note = c.resolution?.to ?? c.reason?.to ?? c.workaround?.to
    return `changed status from ${PROBLEM_STATUS_LABEL[c.status.from as ProblemStatus]} to ${PROBLEM_STATUS_LABEL[c.status.to as ProblemStatus]}${note ? `: “${String(note)}”` : ''}`
  }
  if (a.action === 'change_linked') return `linked change ${String(c.change?.to)}`
  if (a.action === 'change_unlinked') return `unlinked change ${String(c.change?.from)}`
  if (a.action === 'asset_linked') return `linked asset ${String(c.asset?.to)}`
  if (a.action === 'asset_unlinked') return `unlinked asset ${String(c.asset?.from)}`
  return describeEdit(a, LABELS, ['description', 'rootCause', 'workaround'])
}
