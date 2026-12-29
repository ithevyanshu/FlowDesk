import { useHrMe } from '../../hr'
import { useLoad } from '../../leave'
import { TaskList, type ChecklistTask } from '../../moves'
import { RecordHeader } from '../../Record'

/** What's waiting for the person signed in because someone joins or leaves. */
export default function MyTasks() {
  const me = useHrMe()
  const { data, error, reload } = useLoad<ChecklistTask[]>('/hr/tasks')
  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/people', label: 'People' }} title="Joining and leaving tasks" related={me?.hr ? [{ to: '/people/checklists', label: 'Checklists' }] : []} />
      {error && <p className="error">{error}</p>}
      {data &&
        (data.length ? (
          <TaskList tasks={data} canFinish={!!me?.hr} about onChange={reload} />
        ) : (
          <p className="empty">Nothing is waiting for you. When someone you manage joins or leaves, or HR needs something from you, it shows here.</p>
        ))}
    </section>
  )
}
