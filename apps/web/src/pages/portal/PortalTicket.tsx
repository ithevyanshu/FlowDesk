import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { api, ApiError, formatDate, isCustomer, STATUS_LABEL, TYPE_LABEL, type Activity, type ApprovalChain, type Comment, type Ticket, type User } from '../../api'
import { Actions, Answers, Approval, Composer, Fact, Feed, Journey, LOCKED, Merges } from '../TicketDetail'
import { ErrorLine, Loading } from '../../RecordParts'
import { RecordHeader } from '../../Record'

/**
 * A ticket as the person who raised it sees it, in the portal: where it is, the conversation
 * and a reply box. No assignment panel, subtasks or SLA lists: those are the desk's.
 */
export default function PortalTicket({ user }: { user: User }) {
  const { ref = '' } = useParams()
  const [data, setData] = useState<{ ref: string; ticket: Ticket; activity: Activity[]; comments: Comment[]; chain: ApprovalChain } | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  // A customer gets the conversation, without the desk's steps and who takes them.
  const outside = isCustomer(user)
  const reload = () => setVersion((v) => v + 1)

  useEffect(() => {
    let current = true
    const path = `/tickets/${encodeURIComponent(ref)}`
    Promise.all([api<Ticket>(path), outside ? [] : api<Activity[]>(`${path}/activity`), api<Comment[]>(`${path}/comments`), outside ? { steps: [] } : api<ApprovalChain>(`${path}/approvals`)])
      .then(([ticket, activity, comments, chain]) => {
        if (!current) return
        setError('')
        setData({ ref, ticket, activity, comments, chain: chain as ApprovalChain })
      })
      .catch((e) => current && setError(e instanceof ApiError && e.status !== 500 ? 'Ticket not found' : 'Could not load the ticket'))
    return () => {
      current = false
    }
  }, [ref, version, outside])

  if (error)
    return (
      <section className="portal-page">
        <ErrorLine>{error}</ErrorLine>
        <Link to="/portal/tickets">Back to my tickets</Link>
      </section>
    )
  if (!data || data.ref !== ref) return <Loading />
  const { ticket, activity, comments, chain } = data

  return (
    <section className="detail portal-page">
      <RecordHeader
        back={{ to: '/portal/tickets', label: 'My tickets' }}
        number={ticket.number}
        title={ticket.title}
        badges={
          <>
            <span className={`state ${ticket.status}`}>{STATUS_LABEL[ticket.status]}</span>
            <span className="muted">{TYPE_LABEL[ticket.type]}</span>
          </>
        }
      />

      <Journey ticket={ticket} />
      <Actions ticket={ticket} onChanged={reload} />

      <div className="detail-grid">
        <article>
          {ticket.status === 'on_hold' && ticket.onHoldReason && (
            <p className="callout">
              <strong>On hold:</strong> {ticket.onHoldReason}
            </p>
          )}
          {chain.steps.length > 0 && <Approval path={`/tickets/${ticket.number}`} active={ticket.status === 'pending_approval'} chain={chain} onDecided={reload} />}
          <Merges ticket={ticket} />
          {ticket.affectsMe && <p className="callout">{ticket.requester.name} raised this ticket, and it affects you too. You can follow it and reply here.</p>}
          {outside && !ticket.affectsMe && ticket.requester.id !== user.id && <p className="callout">{ticket.requester.name} raised this ticket. You can follow it here; only they can reply.</p>}
          {ticket.resolutionNote && !ticket.mergedInto && (
            <p className={ticket.resolvedAt ? 'callout ok' : 'callout'}>
              {/* Closed without being resolved: the note says it was cancelled. */}
              {ticket.resolvedAt && <strong>Resolution: </strong>}
              {ticket.resolutionNote}
            </p>
          )}
          {/* A catalog item asks its own questions instead. */}
          {(ticket.description || !ticket.catalogItem) && (
            <>
              <h2>Description</h2>
              {ticket.description ? <p className="prewrap">{ticket.description}</p> : <p className="muted">No description.</p>}
            </>
          )}
          <Answers ticket={ticket} />

          <h2>Conversation</h2>
          {outside && !comments.length && <p className="muted">No replies yet.</p>}
          <Feed ticket={ticket} activity={activity} comments={comments} />
          {LOCKED.includes(ticket.status) ? (
            <p className="muted">This ticket is {STATUS_LABEL[ticket.status].toLowerCase()}, so nothing more can be added. Raise a new one if you still need help.</p>
          ) : (
            ticket.canComment && <Composer ticket={ticket} staff={false} onSent={reload} />
          )}
        </article>

        <aside>
          <dl className="facts">
            {outside ? <Fact label="Raised by" value={ticket.requester.name} /> : <Fact label="Being handled by" value={ticket.assignee?.name ?? ticket.group?.name ?? 'Not picked up yet'} />}
            {ticket.catalogItem && <Fact label="Requested item" value={ticket.catalogItem.name} />}
            <Fact label="Opened" value={formatDate(ticket.createdAt)} />
            {ticket.resolvedAt && <Fact label="Resolved" value={formatDate(ticket.resolvedAt)} />}
            {ticket.closedAt && <Fact label="Closed" value={formatDate(ticket.closedAt)} />}
          </dl>
        </aside>
      </div>
    </section>
  )
}
