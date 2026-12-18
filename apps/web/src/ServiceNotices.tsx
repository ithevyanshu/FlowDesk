import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, formatDate } from './api'
import { usePaths } from './paths'
import { ErrorLine, useRun } from './RecordParts'
import { SERVICE_STATUS_LABEL, worstOf, type ServiceStatus, type StatusNotice } from './status'

/** How a service is, as a word with a mark of its own shape, so colour isn't the only sign. */
export function ServiceState({ status }: { status: ServiceStatus }) {
  return <span className={`service-state ${status}`}>{SERVICE_STATUS_LABEL[status]}</span>
}

/** "This is my problem too": joins the notice's incident instead of raising another ticket. */
export function MeToo({ notice, onJoined }: { notice: StatusNotice; onJoined: (notice: StatusNotice) => void }) {
  const paths = usePaths()
  const { busy, error, run } = useRun(() => {}, 'Could not add you. Try again.')
  if (notice.joined)
    return (
      <p className="small">
        You’re on this one
        {notice.incident && (
          <>
            : follow <Link to={paths.ticket(notice.incident.number)}>{notice.incident.number}</Link>
          </>
        )}
        . We’ll email you when it’s fixed.
      </p>
    )
  if (!notice.canJoin) return null
  return (
    <>
      <button type="button" className="secondary small" disabled={busy} onClick={() => void run(async () => onJoined(await api<StatusNotice>(`/status/notices/${notice.id}/affects-me`, { method: 'POST' })))}>
        This is my problem too
      </button>
      <ErrorLine>{error}</ErrorLine>
    </>
  )
}

/**
 * What's wrong right now, shown before someone raises a ticket about it: in the portal, the ticket
 * form, AgentDesk and the Agent Panel. Nothing at all when everything works. `only` narrows it to some notices.
 */
export function ServiceNotices({ only, compact = false }: { only?: string[]; compact?: boolean }) {
  const paths = usePaths()
  const [notices, setNotices] = useState<StatusNotice[]>([])
  useEffect(() => {
    let current = true
    // Without access to the status page there is nothing to show.
    api<StatusNotice[]>('/status/notices/active')
      .then((n) => current && setNotices(n))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [])
  const shown = only ? notices.filter((n) => only.includes(n.id)) : notices
  if (!shown.length) return null
  return (
    <section className={compact ? 'service-notices compact' : 'service-notices'} aria-label="Service status">
      {!compact && (
        <div className="panel-head">
          <h2>Service status</h2>
          <Link to={paths.status}>All services</Link>
        </div>
      )}
      <ul>
        {shown.map((n) => (
          <li key={n.id}>
            <p>
              <strong>{n.title}</strong> <ServiceState status={worstOf(n.services.map((s) => s.status))} />
            </p>
            <p className="small">{n.updates[0]?.body}</p>
            <p className="muted small">
              {n.services.map((s) => s.name).join(', ')}, since {formatDate(n.startedAt)}
            </p>
            <MeToo notice={n} onJoined={(next) => setNotices((list) => list.map((x) => (x.id === next.id ? next : x)))} />
          </li>
        ))}
      </ul>
    </section>
  )
}
