import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api, ApiError, type User } from '../api'
import { Notice, RecordHeader } from '../Record'
import { defaultGreeting, type VirtualAgentInfo } from '../VirtualAgent'
import { PROVIDER_LABEL, type Agent } from './agentTypes'
import { Loading } from '../RecordParts'

interface Values {
  enabled: boolean
  name: string
  greeting: string
  agentId: string
}

/** Administration, AgentDesk: the portal's helper, guided on its own and AI-powered with an agent. */
export default function VirtualAgentSettings({ me }: { me: User }) {
  const [info, setInfo] = useState<VirtualAgentInfo | null>(null)
  const [agents, setAgents] = useState<Agent[]>([])
  const [draft, setDraft] = useState<Values | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    api<VirtualAgentInfo>('/virtual-agent').then(setInfo)
    api<Agent[]>('/agents').then(setAgents)
  }, [])

  if (!info) return <Loading />
  const values: Values = draft ?? { enabled: info.enabled, name: info.name, greeting: info.greeting, agentId: info.agentId ?? '' }
  const picked = agents.find((a) => a.id === values.agentId)
  const firstName = me.name.split(' ')[0] ?? me.name

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      setInfo(
        await api<VirtualAgentInfo>('/virtual-agent', {
          method: 'PATCH',
          body: { enabled: values.enabled, name: values.name.trim(), greeting: values.greeting.trim(), agentId: values.agentId || null },
        }),
      )
      setDraft(null)
      setNotice('Saved.')
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save AgentDesk')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="narrow">
      <RecordHeader title="AgentDesk" />
      <p className="muted">
        AgentDesk is the helper at the bottom right of the portal. On its own it guides people: report a problem, request something, check their tickets, and find
        help articles for what they type. Give it an AI agent and it answers in its own words, acting as the person chatting.{' '}
        <Link to="/topics">Topics</Link> add guided conversations that raise and update tickets step by step.
      </p>

      <form className="form" onSubmit={submit}>
        <label className="check">
          <input type="checkbox" checked={values.enabled} onChange={(e) => setDraft({ ...values, enabled: e.target.checked })} />
          Show AgentDesk in the portal
        </label>

        <label>
          Name
          <input required minLength={2} maxLength={40} value={values.name} onChange={(e) => setDraft({ ...values, name: e.target.value })} />
          <span className="muted small">On its button and at the top of the chat, like “AgentDesk” or “IT help”. People see this name in the portal.</span>
        </label>

        <label>
          AI
          <select value={values.agentId} onChange={(e) => setDraft({ ...values, agentId: e.target.value })}>
            <option value="">None: guided only</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id} disabled={!a.enabled}>
                {a.name}, {PROVIDER_LABEL[a.provider]}
                {a.enabled ? '' : ' (off)'}
              </option>
            ))}
          </select>
          <span className="muted small">
            {agents.length === 0 ? (
              <>
                No AI agents yet. <Link to="/agents/new">Add Claude, ChatGPT or Gemini</Link> to switch on AI answers.
              </>
            ) : picked ? (
              <>
                {picked.name} answers everyone in the portal here, whatever its own chat setting, with the tools it has. <Link to={`/agents/${picked.id}`}>Its settings</Link>
              </>
            ) : (
              'Pick an agent to let AI answer free text. The choices and links stay either way.'
            )}
          </span>
        </label>

        <label>
          Greeting
          <textarea
            rows={3}
            maxLength={500}
            value={values.greeting}
            placeholder={defaultGreeting({ name: values.name || 'AgentDesk', ai: picked ? { id: picked.id, name: picked.name, tools: picked.tools } : null }, firstName)}
            onChange={(e) => setDraft({ ...values, greeting: e.target.value })}
          />
          <span className="muted small">Its first message. Leave empty for the one shown.</span>
        </label>

        <Notice error={error} notice={notice} />
        <div className="actions">
          <button type="submit" disabled={busy || !draft}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </section>
  )
}
