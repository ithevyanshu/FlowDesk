import { Link } from 'react-router'
import { can, type User } from '../api'
import { useFields } from '../fields'
import { PagedList, workQueues } from '../PagedList'
import { problemColumns, problemFilterFields, problemLinks, type ProblemListItem } from '../problems'

/** Every problem: the causes behind incidents, and how many incidents each explains. */
export default function ProblemsList({ me }: { me: User }) {
  const { info } = useFields('problems')
  return (
    <PagedList<ProblemListItem>
      me={me}
      path="/problems"
      list="problems"
      exportTable="problems"
      title="Problems"
      noun={['problem', 'problems']}
      about="A problem is the cause behind one or more incidents."
      views={[
        { label: 'Open', query: { state: 'open', status: '' } },
        { label: 'Known errors', query: { state: '', status: 'known_error' } },
        { label: 'Resolved', query: { state: 'closed', status: '' } },
        { label: 'All', query: { state: '', status: '' } },
      ]}
      queues={workQueues('All problems')}
      placeholder="Search number, title or Sys ID"
      columns={problemColumns(info)}
      filterFields={problemFilterFields(info)}
      related={problemLinks(me)}
      actions={
        can(me, 'problems', 'create') && (
          <Link className="button" to="/problems/new">
            New problem
          </Link>
        )
      }
      empty="No problems in this view"
    />
  )
}
