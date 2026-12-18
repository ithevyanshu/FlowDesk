import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, formatDate, type User } from '../api'
import { ListTable, type Column } from '../ListTable'
import { RecordHeader } from '../Record'
import { SURFACE_LABEL, type AgentSessionSummary } from './agentSessionTypes'

const COLUMNS: Column<AgentSessionSummary>[] = [
  { key: 'started', label: 'Started', className: 'when', render: (s) => <Link to={`/agent-sessions/${s.id}`}>{formatDate(s.startedAt)}</Link>, sortValue: (s) => s.startedAt },
  { key: 'person', label: 'Person', render: (s) => (s.userId ? <Link to={`/users/${s.userId}`}>{s.userName}</Link> : s.userName) },
  { key: 'agent', label: 'Agent', render: (s) => s.agentName },
  { key: 'where', label: 'Where', render: (s) => SURFACE_LABEL[s.surface] },
  { key: 'page', label: 'Page', render: (s) => s.page || <span className="muted">Not recorded</span>, default: false },
  { key: 'messages', label: 'Messages', className: 'num', render: (s) => s.messageCount, sortValue: (s) => s.messageCount },
  { key: 'tools', label: 'Tool calls', className: 'num', render: (s) => s.toolCalls, sortValue: (s) => s.toolCalls },
  {
    key: 'tickets',
    label: 'Tickets raised',
    render: (s) => (s.tickets.length ? s.tickets.map((n, i) => [i > 0 && ', ', <Link key={n} to={`/tickets/${n}`}>{n}</Link>]) : <span className="muted">None</span>),
    sortValue: (s) => s.tickets.length,
  },
  {
    key: 'ended',
    label: 'Ended',
    className: 'when',
    render: (s) => (s.endedAt ? formatDate(s.endedAt) : <span className="muted">Still open</span>),
    sortValue: (s) => s.endedAt,
  },
  { key: 'lastActivity', label: 'Last message', className: 'when', render: (s) => formatDate(s.lastActivityAt), sortValue: (s) => s.lastActivityAt, default: false },
]

/** Every conversation with an AI agent, from the Agent Panel and AgentDesk. Admins only. */
export default function AgentSessions({ me }: { me: User }) {
  const [sessions, setSessions] = useState<AgentSessionSummary[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<AgentSessionSummary[]>('/agent-sessions')
      .then(setSessions)
      .catch(() => setError('Could not load the agent sessions.'))
  }, [])

  return (
    <section>
      <RecordHeader
        title="Agent sessions"
        meta="Every conversation with an AI agent, from the Agent Panel and AgentDesk: who, which agent, every message, the tools it called and the tickets it raised. Kept for 90 days."
        related={[
          { to: '/agents', label: 'AI agents' },
          { to: '/agentdesk', label: 'AgentDesk' },
        ]}
      />
      {error && <p className="error">{error}</p>}
      {!sessions && !error && <p className="muted">Loading…</p>}
      {sessions?.length === 0 && <p className="empty">No agent sessions in the last 90 days.</p>}
      {sessions && sessions.length > 0 && <ListTable list="agent-sessions" columns={COLUMNS} rows={sessions} rowKey={(s) => s.id} me={me} />}
    </section>
  )
}
