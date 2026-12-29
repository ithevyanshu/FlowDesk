import { useSearchParams } from 'react-router'
import { can, type User } from '../api'
import { ActivityItem, isOverdue, useActivities, type CustomerActivity } from '../activities'
import { RecordHeader } from '../Record'
import { ErrorLine } from '../RecordParts'
import { dayKey } from '../time'

/** What's still to do for customers, by when. Reminder emails open it. */
export default function FollowUps({ me }: { me: User }) {
  const [params, setParams] = useSearchParams()
  const everyone = params.get('owner') === 'all'
  const { page, error, reload, more } = useActivities(`state=open${everyone ? '' : '&owner=me'}`, 50)
  const today = dayKey(new Date())
  const items = page?.items ?? []
  const groups: { title: string; items: CustomerActivity[] }[] = [
    { title: 'Overdue', items: items.filter(isOverdue) },
    { title: 'Today', items: items.filter((a) => a.dueDate === today) },
    { title: 'Coming up', items: items.filter((a) => a.dueDate && a.dueDate > today) },
    { title: 'No date', items: items.filter((a) => !a.dueDate) },
  ].filter((g) => g.items.length)
  return (
    <section className="follow-ups">
      <RecordHeader
        title="Follow-ups"
        meta="Calls, meetings and tasks still to do. Add them on a company, contact or deal."
        related={[
          ...(can(me, 'deals', 'read') ? [{ to: '/crm/deals', label: 'Deals' }] : []),
          ...(can(me, 'companies', 'read') ? [{ to: '/crm/companies', label: 'Companies' }] : []),
        ]}
      />
      <div className="tabs" role="group" aria-label="Whose follow-ups">
        <button type="button" className={everyone ? 'tab' : 'tab active'} aria-pressed={!everyone} onClick={() => setParams({})}>
          Mine
        </button>
        <button type="button" className={everyone ? 'tab active' : 'tab'} aria-pressed={everyone} onClick={() => setParams({ owner: 'all' })}>
          Everyone’s
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
      {!page && !error && <p className="muted">Loading…</p>}
      {page && !items.length && <p className="muted">Nothing to do{everyone ? '' : ' for you'} right now.</p>}
      {groups.map((g) => (
        <section key={g.title} className="related-list" aria-label={g.title}>
          <div className="related-list-head">
            <h2>{g.title}</h2>
          </div>
          <ul className="activity-list">
            {g.items.map((a) => (
              <ActivityItem key={a.id} me={me} activity={a} onChanged={reload} />
            ))}
          </ul>
        </section>
      ))}
      {more && (
        <button type="button" className="secondary small" onClick={more}>
          Show more
        </button>
      )}
      {page && !more && page.total > items.length && (
        <p className="muted small">
          Showing the first {items.length} of {page.total}.
        </p>
      )}
    </section>
  )
}
