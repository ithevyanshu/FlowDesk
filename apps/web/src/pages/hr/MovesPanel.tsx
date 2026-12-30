import { type FormEvent } from 'react'
import { useGo } from '../../nav/addresses'
import { Link } from '../../nav/Link'
import { api } from '../../api'
import { EmployeePicker, formatDay, readEmployee, type Employee } from '../../hr'
import { useLoad } from '../../leave'
import { TaskList, type ChecklistTask } from '../../moves'
import { ErrorLine, useRun } from '../../RecordParts'
import type { Template } from './Checklists'

interface Checklist {
  id: string
  kind: 'joining' | 'leaving'
  name: string
  day: string
  request: string | null
  tasks: ChecklistTask[]
}

/** Joining and leaving checklists on someone's page. They see their own tasks; HR and managers all of them. */
export function ChecklistPanel({ employee }: { employee: Employee }) {
  const path = `/hr/employees/${employee.number}/checklists`
  const { data, reload } = useLoad<Checklist[]>(path)
  const templates = useLoad<Template[]>(employee.canEdit ? '/hr/checklists' : null)
  const { busy, error, run } = useRun(reload)
  const usable = templates.data?.filter((t) => t.active && (t.kind === 'joining' ? employee.joinedOn : employee.lastWorkingDay)) ?? []
  if (!data || (!data.some((c) => c.tasks.length) && !employee.canEdit)) return null
  return (
    <section aria-labelledby="checklists-title">
      <h2 id="checklists-title">Joining and leaving</h2>
      {data.map((c) => (
        <details key={c.id} className="leave-card" open={c.tasks.some((t) => !t.done)}>
          <summary>
            {c.name}, {formatDay(c.day)}{' '}
            <span className="muted small">
              {c.tasks.filter((t) => t.done).length} of {c.tasks.length} done{c.request && !employee.self ? `, IT’s part is ${c.request}` : ''}
            </span>
          </summary>
          <TaskList tasks={c.tasks} canFinish={employee.canEdit} who onChange={reload} />
        </details>
      ))}
      {employee.canEdit && (
        <>
          {usable.length > 0 ? (
            <form
              className="link-form"
              onSubmit={(e: FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const templateId = new FormData(e.currentTarget).get('templateId')
                void run(() => api(path, { body: { templateId } }))
              }}
            >
              <label>
                Checklist
                <select name="templateId" defaultValue={usable.find((t) => t.kind === (employee.lastWorkingDay ? 'leaving' : 'joining'))?.id}>
                  {usable.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="secondary" disabled={busy}>
                Start checklist
              </button>
            </form>
          ) : (
            templates.data && (
              <p className="muted small">{templates.data.length ? 'Give them a joining date or a last working day to start a checklist.' : <Link to="/hr/checklists">Set up checklists for joiners and leavers</Link>}</p>
            )
          )}
          <ErrorLine>{error}</ErrorLine>
        </>
      )}
    </section>
  )
}

interface Handover {
  account: { active: boolean } | null
  assets: { id: string; tag: string; name: string }[]
  tickets: string[]
  subtasks: string[]
  groups: string[]
  deals: string[]
  reports: { number: string; name: string }[]
}

/** What someone leaving still holds, for HR and the managers above them. */
export function HandoverPanel({ employee, onSaved }: { employee: Employee; onSaved: () => void }) {
  const path = `/hr/employees/${employee.number}`
  const { data, reload } = useLoad<Handover>(`${path}/handover`)
  const { busy, error, run } = useRun(() => (reload(), onSaved()))
  if (!data) return null
  const held: [string, string[]][] = [
    ['Assets to return', data.assets.map((a) => `${a.tag} ${a.name}`)],
    ['Open tickets', data.tickets],
    ['Open subtasks', data.subtasks],
    ['Groups they manage', data.groups],
    ['Open deals', data.deals],
    ['People who report to them', data.reports.map((r) => r.name)],
  ]
  const some = held.filter(([, list]) => list.length)
  return (
    <section aria-labelledby="handover-title">
      <h2 id="handover-title">To hand over</h2>
      <p className="muted small">{!data.account ? 'They have no FlowDesk account.' : data.account.active ? 'Their account is switched off after their last working day, unless HR setup says otherwise.' : 'Their account is switched off.'}</p>
      {some.length ? (
        <dl className="facts plan-facts">
          {some.map(([label, list]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{list.join(', ')}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p>Nothing. No assets, open work or people are theirs any more.</p>
      )}
      {employee.canEdit && data.reports.length > 0 && (
        <form
          className="link-form"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const typed = String(new FormData(e.currentTarget).get('manager') ?? '')
            void run(async () => api(`${path}/reports`, { body: { manager: await readEmployee(typed) } }))
          }}
        >
          <EmployeePicker label="Everyone who reports to them moves to" name="manager" exclude={employee.number} hint="One of them can take over: the others then report to that person." />
          <button type="submit" className="secondary" disabled={busy}>
            Move them
          </button>
        </form>
      )}
      <ErrorLine>{error}</ErrorLine>
    </section>
  )
}

/** Only for someone who has left. There's no way back, so it asks for their number. */
export function DeleteRecord({ employee }: { employee: Employee }) {
  const go = useGo()
  const { busy, error, run } = useRun(() => void go('/hr/people?status=left'))
  return (
    <details className="leave-card">
      <summary>Delete this record</summary>
      <p>Their details, leave, attendance, documents, pay and history go for good, from here on: backups made before still have them until those are deleted. Tickets they raised or worked stay, with their account’s name.</p>
      <form
        className="link-form"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault()
          const number = new FormData(e.currentTarget).get('number')
          void run(() => api(`/hr/employees/${employee.number}`, { method: 'DELETE', body: { number } }))
        }}
      >
        <label>
          Type {employee.number} to confirm
          <input name="number" required autoComplete="off" maxLength={20} />
        </label>
        <button type="submit" className="danger" disabled={busy}>
          Delete for good
        </button>
      </form>
      <ErrorLine>{error}</ErrorLine>
    </details>
  )
}
