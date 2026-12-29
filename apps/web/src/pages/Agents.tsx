import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '../api'
import { ListTable, type Column } from '../ListTable'
import { CHAT_LABEL, PROVIDER_LABEL, type Agent } from './agentTypes'
import { ErrorLine, Loading } from '../RecordParts'
import { RecordHeader } from '../Record'

const COLUMNS: Column<Agent>[] = [
  { key: 'name', label: 'Name', render: (a) => <Link to={`/agents/${a.id}`}>{a.name}</Link> },
  { key: 'model', label: 'Model', render: (a) => `${PROVIDER_LABEL[a.provider]}, ${a.model}` },
  { key: 'chat', label: 'Chat', render: (a) => CHAT_LABEL[a.chat] },
  { key: 'tools', label: 'Tools', render: (a) => (a.tools.length ? `${a.tools.length} of 7` : 'None') },
  { key: 'enabled', label: 'State', render: (a) => (a.enabled ? 'On' : 'Off') },
]

/** AI agents in this workspace. Admins only. */
export default function Agents() {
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
      <RecordHeader
        title="AI agents"
        meta="Add Claude, ChatGPT or Gemini with your own API key. People chat with an agent from the button at the bottom right, and it can use the tools you give it, always as the person it’s talking to. To connect an outside assistant instead, people make an access token from their account menu."
        actions={
          <Link to="/agents/new" className="button">
            New agent
          </Link>
        }
        related={[
          { to: '/agent-sessions', label: 'Agent sessions' },
          { to: '/topics', label: 'Topics' },
        ]}
      />
      <ErrorLine>{error}</ErrorLine>
      {!agents && !error && <Loading />}
      {agents && (
        <ListTable
          list="agents"
          columns={COLUMNS}
          rows={agents}
          rowKey={(a) => a.id}
          empty={
            <>
              No agents yet. <button className="link-button" onClick={() => navigate('/agents/new')}>Add the first one</button>.
            </>
          }
        />
      )}
    </section>
  )
}
