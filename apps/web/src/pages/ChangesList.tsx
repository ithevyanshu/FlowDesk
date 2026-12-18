import { Link } from 'react-router'
import { can, type User } from '../api'
import { changeColumns, changeFilterFields, changeLinks, type ChangeListItem } from '../changes'
import { useFields } from '../fields'
import { PagedList, workQueues } from '../PagedList'

/** Every change: what's being planned, waiting for a board, on the calendar or done. */
export default function ChangesList({ me }: { me: User }) {
  const { info } = useFields('changes')
  return (
    <PagedList<ChangeListItem>
      me={me}
      path="/changes"
      list="changes"
      exportTable="changes"
      title="Changes"
      noun={['change', 'changes']}
      views={[
        { label: 'Open', query: { state: 'open', status: '' } },
        { label: 'Waiting for approval', query: { state: '', status: 'authorize' } },
        { label: 'Scheduled', query: { state: '', status: 'scheduled,implement' } },
        { label: 'Closed', query: { state: 'closed', status: '' } },
        { label: 'All', query: { state: '', status: '' } },
      ]}
      queues={workQueues('All changes')}
      placeholder="Search number, title or Sys ID"
      columns={changeColumns(info)}
      filterFields={changeFilterFields(info)}
      related={changeLinks(me).slice(1)}
      actions={
        can(me, 'changes', 'create') && (
          <Link className="button" to="/changes/new">
            New change
          </Link>
        )
      }
      empty="No changes in this view"
    />
  )
}
