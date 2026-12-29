import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, formatDate, STATUS_LABEL, type CatalogItem, type Page, type TicketListItem, type User } from '../api'
import { useArticles } from '../useArticles'
import { ServiceNotices } from '../ServiceNotices'
import { ArticleList } from './Knowledge'
import { Loading } from '../RecordParts'

const OPEN = 'new,pending_approval,assigned,in_progress,on_hold,resolved'

/**
 * The requester's home: answers first (search the knowledge base), then the
 * two ways to ask for help, then the tickets they already have.
 */
export default function Portal({ user }: { user: User }) {
  const [q, setQ] = useState('')
  const results = useArticles(q, { limit: '6' })
  const searching = q.trim().length > 0
  const [catalog, setCatalog] = useState<CatalogItem[]>([])
  const [mine, setMine] = useState<TicketListItem[] | null>(null)

  useEffect(() => {
    api<CatalogItem[]>('/catalog-items').then(setCatalog)
    api<Page<TicketListItem>>(`/tickets?${new URLSearchParams({ requester: 'involved', status: OPEN, pageSize: '10' })}`).then((p) => setMine(p.items))
  }, [])

  const waiting = mine?.filter((t) => t.status === 'resolved') ?? []
  const firstName = user.name.split(' ')[0]

  return (
    <section className="portal">
      <div className="portal-search">
        <h1>How can we help, {firstName}?</h1>
        <input
          type="search"
          aria-label="Search help articles"
          placeholder="Describe the problem, e.g. VPN won't connect"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus
        />
        {searching && (
          <div className="portal-results" aria-live="polite">
            {results === null ? null : results.length ? (
              <ArticleList articles={results} />
            ) : (
              <p className="muted">No articles match. Raise a ticket below and the service desk will help.</p>
            )}
          </div>
        )}
      </div>

      <ServiceNotices />

      {waiting.length > 0 && (
        <div className="notice" role="status">
          {waiting.length === 1 ? 'One of your tickets has' : `${waiting.length} of your tickets have`} been resolved. Check the fix, then close or
          reopen: <Link to={`/portal/tickets/${waiting[0].number}`}>{waiting[0].number}</Link>
          {waiting.length > 1 && (
            <>
              {' '}
              and <Link to="/portal/tickets?show=resolved">the others</Link>
            </>
          )}
          .
        </div>
      )}

      <div className="portal-ask">
        <Link to={`/portal/report${q.trim() ? `?${new URLSearchParams({ title: q.trim() })}` : ''}`} className="ask">
          <span className="ask-title">Report an incident</span>
          <span className="ask-note">Something is broken or not working as it should.</span>
        </Link>
        <div className="ask">
          <span className="ask-title">Request something</span>
          <span className="ask-note">Equipment, software or access.</span>
          {catalog.length > 0 && (
            <ul className="ask-items">
              {catalog.map((i) => (
                <li key={i.id}>
                  <Link to={`/portal/request?${new URLSearchParams({ item: i.id })}`}>{i.name}</Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h2>Your open tickets</h2>
          <Link to="/portal/tickets">All your tickets</Link>
        </div>
        {mine === null ? (
          <Loading />
        ) : mine.length === 0 ? (
          <p className="muted">You have no open tickets.</p>
        ) : (
          <ul className="recent">
            {mine.map((t) => (
              <li key={t.id}>
                <Link to={`/portal/tickets/${t.number}`} className="recent-row">
                  <span className="num">{t.number}</span>
                  <span className="recent-title">{t.title}</span>
                  <span className={`state ${t.status}`}>{STATUS_LABEL[t.status]}</span>
                  <span className="when">{formatDate(t.updatedAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {!searching && <PopularArticles />}
    </section>
  )
}

function PopularArticles() {
  const latest = useArticles('', { limit: '4' }, { delay: 0 })
  if (!latest?.length) return null
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Help articles</h2>
        <Link to="/portal/kb">Browse all</Link>
      </div>
      <ArticleList articles={latest} />
    </div>
  )
}
