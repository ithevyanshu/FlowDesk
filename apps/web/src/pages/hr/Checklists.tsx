import { useState, type FormEvent } from 'react'
import { api } from '../../api'
import { useLoad } from '../../leave'
import { KIND_LABEL, OWNER_LABEL, type TaskOwner } from '../../moves'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'

interface Step {
  title: string
  owner: TaskOwner
  days: number
  groupId: string | null
}
export interface Template {
  id: string
  kind: 'joining' | 'leaving'
  name: string
  steps: Step[]
  active: boolean
}
interface Group {
  id: string
  name: string
}

/** What has to happen when people join and leave. HR only. */
export default function Checklists() {
  const templates = useLoad<Template[]>('/hr/checklists')
  const groups = useLoad<Group[]>('/hr/groups')
  const [open, setOpen] = useState<string | null>(null)
  const starter = useRun(templates.reload)
  const remove = useRun(templates.reload)
  const done = () => (setOpen(null), templates.reload())
  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/hr/tasks', label: 'Tasks' }} title="Checklists" />
      <p className="muted">Start one from an employee’s page. HR, the manager and the employee get their tasks; IT’s become subtasks of one request on the service desk. Changing a checklist here doesn’t change the ones already started.</p>
      <ErrorLine>{templates.error || groups.error}</ErrorLine>
      {!templates.data && !templates.error && <Loading />}
      {templates.data?.length === 0 && open !== 'new' && (
        <form
          className="noteform"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const groupId = new FormData(e.currentTarget).get('groupId')
            void starter.run(() => api('/hr/checklists/starter', { body: { groupId } }))
          }}
        >
          <label>
            Start from one for joiners and one for leavers. Who does IT’s part?
            <GroupSelect groups={groups.data} />
          </label>
          <div className="row">
            <button type="submit" disabled={starter.busy || !groups.data?.length}>
              Add both checklists
            </button>
          </div>
          {groups.data?.length === 0 && <p className="hint">There are no groups yet. An admin adds them under Groups.</p>}
          <ErrorLine>{starter.error}</ErrorLine>
        </form>
      )}
      <ErrorLine>{remove.error}</ErrorLine>
      <ul className="corrections">
        {templates.data?.map((t) => (
          <li key={t.id}>
            {open === t.id ? (
              <TemplateForm template={t} groups={groups.data ?? []} onDone={done} onCancel={() => setOpen(null)} />
            ) : (
              <>
                <div className="related-list-head">
                  <h2>{t.name}</h2>
                  <span className="related-list-actions">
                    <button type="button" className="secondary small" onClick={() => setOpen(t.id)}>
                      Change
                    </button>
                    <button type="button" className="secondary small" disabled={remove.busy} onClick={() => confirm(`Remove the checklist “${t.name}”? Ones already started stay.`) && void remove.run(() => api(`/hr/checklists/${t.id}`, { method: 'DELETE' }))}>
                      Remove
                    </button>
                  </span>
                </div>
                <p className="muted small">
                  {KIND_LABEL[t.kind]}, {t.steps.length} {t.steps.length === 1 ? 'task' : 'tasks'}
                  {!t.active && ', not in use'}
                </p>
                <ul className="link-list">
                  {t.steps.map((s, i) => (
                    <li key={i}>
                      <span className="link-title">{s.title}</span>
                      <span className="muted">{s.owner === 'it' ? (groups.data?.find((g) => g.id === s.groupId)?.name ?? 'IT, no group') : OWNER_LABEL[s.owner]}</span>
                      <span className="muted">{when(s.days, t.kind)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </li>
        ))}
      </ul>
      {open === 'new' ? (
        <TemplateForm groups={groups.data ?? []} onDone={done} onCancel={() => setOpen(null)} />
      ) : (
        <button type="button" className="secondary" onClick={() => setOpen('new')}>
          Add checklist
        </button>
      )}
    </section>
  )
}

function when(days: number, kind: Template['kind']) {
  const day = kind === 'joining' ? 'the first day' : 'the last day'
  return days === 0 ? `On ${day}` : `${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} ${days < 0 ? 'before' : 'after'} ${day}`
}

function GroupSelect({ groups, value, onChange }: { groups: Group[] | null; value?: string | null; onChange?: (id: string) => void }) {
  return (
    <select name="groupId" required aria-label="Group" {...(onChange ? { value: value ?? '', onChange: (e) => onChange(e.target.value) } : { defaultValue: '' })}>
      <option value="" disabled>
        Choose a group
      </option>
      {groups?.map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
    </select>
  )
}

function TemplateForm({ template: t, groups, onDone, onCancel }: { template?: Template; groups: Group[]; onDone: () => void; onCancel: () => void }) {
  const [steps, setSteps] = useState<(Step & { key: number })[]>(() => (t?.steps ?? [{ title: '', owner: 'hr', days: 0, groupId: null }]).map((s, key) => ({ ...s, key })))
  const { busy, error, run } = useRun(onDone)
  const change = (key: number, part: Partial<Step>) => setSteps((all) => all.map((s) => (s.key === key ? { ...s, ...part } : s)))
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const body = { kind: form.get('kind'), name: form.get('name'), active: t ? form.has('active') : true, steps: steps.map(({ title, owner, days, groupId }) => ({ title, owner, days, groupId: owner === 'it' ? groupId : null })) }
        void run(() => api(t ? `/hr/checklists/${t.id}` : '/hr/checklists', { method: t ? 'PUT' : 'POST', body }))
      }}
    >
      <div className="leave-fields">
        <label>
          Name
          <input name="name" required minLength={2} maxLength={120} defaultValue={t?.name} />
        </label>
        <label>
          For
          <select name="kind" defaultValue={t?.kind ?? 'joining'}>
            <option value="joining">Someone joining</option>
            <option value="leaving">Someone leaving</option>
          </select>
        </label>
      </div>
      <p className="hint">Days count from the first or the last day: -3 is three days before it.</p>
      <ol className="step-rows">
        {steps.map((s, i) => (
          <li key={s.key}>
            <input aria-label={`Task ${i + 1}`} required minLength={3} maxLength={200} value={s.title} onChange={(e) => change(s.key, { title: e.target.value })} placeholder="What has to happen" />
            <select aria-label={`Who does task ${i + 1}`} value={s.owner} onChange={(e) => change(s.key, { owner: e.target.value as TaskOwner })}>
              {Object.entries(OWNER_LABEL).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
            {s.owner === 'it' && <GroupSelect groups={groups} value={s.groupId} onChange={(groupId) => change(s.key, { groupId })} />}
            <input className="step-days" aria-label={`Days for task ${i + 1}`} type="number" required min={-120} max={365} value={s.days} onChange={(e) => change(s.key, { days: Number(e.target.value) })} />
            <button type="button" className="link" disabled={steps.length === 1} onClick={() => setSteps((all) => all.filter((x) => x.key !== s.key))} aria-label={`Remove task ${i + 1}`}>
              Remove
            </button>
          </li>
        ))}
      </ol>
      <div>
        <button type="button" className="secondary small" onClick={() => setSteps((all) => [...all, { title: '', owner: 'hr', days: 0, groupId: null, key: Math.max(...all.map((x) => x.key)) + 1 }])}>
          Add task
        </button>
      </div>
      {t && (
        <label className="check">
          <input type="checkbox" name="active" defaultChecked={t.active} /> In use
        </label>
      )}
      <div className="row">
        <button type="submit" disabled={busy}>
          {t ? 'Save checklist' : 'Add checklist'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}
