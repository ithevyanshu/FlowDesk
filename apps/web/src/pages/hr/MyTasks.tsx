import { useHrMe, useHrHome } from '../../hr'
import { useLoad } from '../../leave'
import { TaskList, type ChecklistTask } from '../../moves'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading } from '../../RecordParts'

/** What's waiting for the person signed in because someone joins or leaves. */
export default function MyTasks() {
  const home = useHrHome()
  const me = useHrMe()
  const { data, error, reload } = useLoad<ChecklistTask[]>('/hr/tasks')
  return (
    <section className="narrow-wide">
      <RecordHeader back={home} title="Joining and leaving tasks" related={me?.hr ? [{ to: '/hr/checklists', label: 'Checklists' }] : []} />
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data &&
        (data.length ? (
          <TaskList tasks={data} canFinish={!!me?.hr} about onChange={reload} />
        ) : (
          <p className="empty">Nothing is waiting for you. When someone you manage joins or leaves, or HR needs something from you, it shows here.</p>
        ))}
    </section>
  )
}
