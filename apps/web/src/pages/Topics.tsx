import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, formatDate, type User } from '../api'
import { ListTable, type Column } from '../ListTable'
import { AUDIENCE_LABEL, type Topic } from './topicTypes'

const COLUMNS: Column<Topic>[] = [
  { key: 'name', label: 'Name', render: (t) => <Link to={`/topics/${t.id}`}>{t.name}</Link> },
  { key: 'audience', label: 'Runs in', render: (t) => AUDIENCE_LABEL[t.audience] },
  { key: 'keywords', label: 'Starts when someone types', render: (t) => (t.keywords.length ? t.keywords.join(', ') : 'Buttons only') },
  { key: 'blocks', label: 'Blocks', render: (t) => t.flow.nodes.length },
  { key: 'enabled', label: 'State', render: (t) => (t.enabled ? 'On' : 'Off') },
  { key: 'updatedAt', label: 'Updated', render: (t) => formatDate(t.updatedAt), sortValue: (t) => t.updatedAt },
]

/** Administration, Topics: guided conversations for AgentDesk and the Agent Panel. Admins only. */
export default function Topics({ me }: { me: User }) {
  const [topics, setTopics] = useState<Topic[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api<Topic[]>('/topics')
      .then(setTopics)
      .catch(() => setError('Could not load the topics.'))
  }, [])

  return (
    <section>
      <div className="toolbar">
        <h1>Topics</h1>
        <Link to="/topics/new" className="button">
          New topic
        </Link>
      </div>
      <p className="muted">
        A topic walks people through a task in AgentDesk or the Agent Panel: it asks questions, branches on the answers, and raises or updates tickets
        and articles as the person chatting. It starts when someone types one of its keywords, from its button, or when an AI agent offers it.
      </p>
      {error && <p className="error">{error}</p>}
      {topics?.length === 0 && (
        <p className="empty">
          No topics yet. <Link to="/topics/new">Design the first one</Link>: drag blocks onto the canvas and join them with arrows.
        </p>
      )}
      {topics && topics.length > 0 && <ListTable list="topics" columns={COLUMNS} rows={topics} rowKey={(t) => t.id} me={me} />}
    </section>
  )
}
