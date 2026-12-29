import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { api, ApiError, formatDate } from '../api'
import { Markdown } from '../Markdown'
import { RecordHeader } from '../Record'
import { SURFACE_LABEL, type AgentSession } from './agentSessionTypes'
import { ErrorLine, Loading } from '../RecordParts'

/** One agent session's transcript: every message, and each tool the agent called on the way. */
export default function AgentSessionDetail() {
  const { id = '' } = useParams()
  const [session, setSession] = useState<AgentSession | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<AgentSession>(`/agent-sessions/${encodeURIComponent(id)}`)
      .then(setSession)
      .catch((e) => setError(e instanceof ApiError && e.status === 404 ? 'This session doesn’t exist, or was deleted after 90 days.' : 'Could not load the session.'))
  }, [id])

  if (error)
    return (
      <section className="narrow">
        <ErrorLine>{error}</ErrorLine>
        <Link to="/agent-sessions">All agent sessions</Link>
      </section>
    )
  if (!session) return <Loading />

  return (
    <section className="agent-session">
      <RecordHeader
        back={{ to: '/agent-sessions', label: 'Agent sessions' }}
        title={`${session.userName} with ${session.agentName}`}
        meta={`${SURFACE_LABEL[session.surface]}${session.page ? `, on ${session.page}` : ''}. Started ${formatDate(session.startedAt)}, ${
          session.endedAt ? `ended ${formatDate(session.endedAt)}` : 'still open'
        }.`}
      />
      <dl className="facts session-facts">
        <div>
          <dt>Person</dt>
          <dd>{session.userId ? <Link to={`/users/${session.userId}`}>{session.userName}</Link> : session.userName}</dd>
        </div>
        <div>
          <dt>Agent</dt>
          <dd>{session.agentId ? <Link to={`/agents/${session.agentId}`}>{session.agentName}</Link> : session.agentName}</dd>
        </div>
        <div>
          <dt>Tool calls</dt>
          <dd>{session.toolCalls}</dd>
        </div>
        <div>
          <dt>Tickets raised</dt>
          <dd>{session.tickets.length ? session.tickets.map((n, i) => [i > 0 && ', ', <Link key={n} to={`/tickets/${n}`}>{n}</Link>]) : 'None'}</dd>
        </div>
        <div>
          <dt>Sys ID</dt>
          <dd className="sys-id">{session.id}</dd>
        </div>
      </dl>

      <h2>Transcript</h2>
      <ol className="transcript">
        {session.messages.map((m, i) => (
          <li key={i} className={`transcript-turn ${m.role}${m.failed ? ' failed' : ''}`}>
            <div className="transcript-who">
              <strong>{m.role === 'user' ? session.userName : session.agentName}</strong>
              <time className="when">{formatDate(m.at)}</time>
            </div>
            {m.tools && m.tools.length > 0 && (
              <ul className="transcript-tools" aria-label="Tools called">
                {m.tools.map((t, j) => (
                  <li key={j} className={t.ok ? '' : 'failed'}>
                    <details>
                      <summary>
                        {t.label} <code>{t.tool}</code> {t.ok ? '' : <span className="error">refused: {t.error}</span>}
                      </summary>
                      <pre>{JSON.stringify(t.input, null, 2)}</pre>
                    </details>
                  </li>
                ))}
              </ul>
            )}
            {m.role === 'assistant' && !m.failed ? <Markdown source={m.content} /> : <p className="prewrap">{m.content}</p>}
          </li>
        ))}
      </ol>
    </section>
  )
}
