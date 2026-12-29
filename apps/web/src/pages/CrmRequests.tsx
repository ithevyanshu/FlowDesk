import { Link, useSearchParams } from 'react-router'
import { ActivityItem, useActivities } from '../activities'
import { can, type User } from '../api'
import { RecordHeader } from '../Record'
import { ErrorLine } from '../RecordParts'

/** What customers asked for in their portal. Those with nobody to look after them are only here. */
export default function CrmRequests({ me }: { me: User }) {
  const [params, setParams] = useSearchParams()
  const answered = params.get('show') === 'answered'
  const { page, error, reload, more } = useActivities(`asked=true&state=${answered ? 'done' : 'open'}`, 50)
  return (
    <section className="follow-ups">
      <RecordHeader title="Customer requests" meta="What customers asked for in their portal. Edit one to write an answer they can read, then mark it as done." />
      <div className="tabs" role="group" aria-label="Which requests">
        <button type="button" className={answered ? 'tab' : 'tab active'} aria-pressed={!answered} onClick={() => setParams({})}>
          Waiting
        </button>
        <button type="button" className={answered ? 'tab active' : 'tab'} aria-pressed={answered} onClick={() => setParams({ show: 'answered' })}>
          Done
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
      {!page && !error && <p className="muted">Loading…</p>}
      {page && !page.items.length && <p className="muted">{answered ? 'None yet.' : 'Nothing waiting.'}</p>}
      <ul className="activity-list">
        {page?.items.map((a) => (
          <ActivityItem key={a.id} me={me} activity={a} onChanged={reload}>
            {a.asked === 'sales' && !a.doneOn && a.company && can(me, 'deals', 'create') && <Link to={`/crm/deals/new?company=${a.company.number}`}>Make a deal of it</Link>}
          </ActivityItem>
        ))}
      </ul>
      {more && (
        <button type="button" className="secondary small" onClick={more}>
          Show more
        </button>
      )}
    </section>
  )
}
