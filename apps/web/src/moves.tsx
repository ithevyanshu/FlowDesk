// Joining, leaving and documents: what their pages share.
import { api } from './api'
import { formatDay } from './hr'
import { todayText } from './leave'
import { ErrorLine, useRun } from './RecordParts'

export type TaskOwner = 'hr' | 'manager' | 'employee' | 'it'
export const OWNER_LABEL: Record<TaskOwner, string> = { hr: 'HR', manager: 'Their manager', employee: 'The employee', it: 'IT' }
export const KIND_LABEL = { joining: 'Joining', leaving: 'Leaving' } as const
export interface ChecklistTask {
  id: string
  kind: 'joining' | 'leaving'
  title: string
  owner: TaskOwner
  dueOn: string
  done: boolean
  doneBy: string | null
  /** IT's own record of it: that's where it's finished. */
  subtask: string | null
  yours: boolean
  employee: { number: string; name: string }
}

/** Tasks to tick off. `who` says whose each is; `about` says which person it's for. */
export function TaskList({ tasks, canFinish, who, about, onChange }: { tasks: ChecklistTask[]; canFinish: boolean; who?: boolean; about?: boolean; onChange: () => void }) {
  const { busy, error, run } = useRun(onChange)
  const today = todayText()
  return (
    <>
      <ul className="link-list hr-tasks">
        {tasks.map((t) => (
          <li key={t.id}>
            <label className="check link-title">
              <input type="checkbox" checked={t.done} disabled={busy || !!t.subtask || !(t.yours || canFinish)} onChange={(e) => void run(() => api(`/hr/tasks/${t.id}`, { method: 'PATCH', body: { done: e.target.checked } }))} />
              <span className={t.done ? 'done' : undefined}>
                {t.title}
                {about && <span className="muted"> for {t.employee.name}</span>}
              </span>
            </label>
            {who && <span className="muted">{t.subtask ? `IT, ${t.subtask}` : OWNER_LABEL[t.owner]}</span>}
            <span className={!t.done && t.dueOn < today ? 'late' : 'muted'}>{t.done ? (t.doneBy ? `Done by ${t.doneBy}` : 'Done') : `${t.dueOn < today ? 'Was due' : 'Due'} ${formatDay(t.dueOn)}`}</span>
          </li>
        ))}
      </ul>
      <ErrorLine>{error}</ErrorLine>
    </>
  )
}
