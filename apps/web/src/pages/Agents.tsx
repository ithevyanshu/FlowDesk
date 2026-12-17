import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, type User } from '../api'
import { ListTable, type Column } from '../ListTable'
import { CHAT_LABEL, PROVIDER_LABEL, type Agent } from './agentTypes'

const COLUMNS: Column<Agent>[] = [
  { key: 'name', label: 'Name', render: (a) => <Link to={`/agents/${a.id}`}>{a.name}</Link> },
  { key: 'model', label: 'Model', render: (a) => `${PROVIDER_LABEL[a.provider]}, ${a.model}` },
  { key: 'chat', label: 'Chat', render: (a) => CHAT_LABEL[a.chat] },
  { key: 'tools', label: 'Tools', render: (a) => (a.tools.length ? `${a.tools.length} of 7` : 'None') },
  { key: 'enabled', label: 'State', render: (a) => (a.enabled ? 'On' : 'Off') },
]

/** AI agents in this workspace. Admins only. */
export default function Agents({ me }: { me: User }) {
  const [agents, setAgents] = useState<Agent[] | null>(null)
  const [error, setError] = useState('')
  const navigate = useNavigate()

  useEffect(() => {
    api<Agent[]>('/agents')
      .then(setAgents)
      .catch(() => setError('Could not load the agents'))
  }, [])

  return (
    <section>
      <div className="toolbar">
        <h1>AI agents</h1>
        <Link to="/agents/new" className="button">
          New agent
        </Link>
      </div>
      <p className="muted">
        Add Claude, ChatGPT or Gemini with your own API key. People chat with an agent from the button at the bottom right, and it can use the tools you give it, always as the
        person it’s talking to. To connect an outside assistant instead, people make an access token from their account menu.
      </p>
      {error && <p className="error">{error}</p>}
      {agents?.length === 0 && (
        <p className="empty">
          No agents yet. <button className="link-button" onClick={() => navigate('/agents/new')}>Add the first one</button>.
        </p>
      )}
      {agents && agents.length > 0 && <ListTable list="agents" columns={COLUMNS} rows={agents} rowKey={(a) => a.id} me={me} />}
    </section>
  )
}
