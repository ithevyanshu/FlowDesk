import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, formatDate } from '../api'
import { Notice, RecordHeader } from '../Record'
import { PROVIDER_LABEL, type Agent, type AgentOptions, type AiProvider } from './agentTypes'
import { ErrorLine, Loading } from '../RecordParts'

type Draft = Pick<Agent, 'name' | 'provider' | 'model' | 'instructions' | 'tools' | 'chat' | 'enabled'> & { apiKey: string }

const BLANK: Draft = { name: '', provider: 'anthropic', model: 'claude-sonnet-5-5', apiKey: '', instructions: '', tools: ['search_articles', 'read_article'], chat: 'everyone', enabled: true }

/** Add or change an AI agent: its model and key, what it may do, and who chats with it. */
export default function AgentForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [options, setOptions] = useState<AgentOptions | null>(null)
  const [agent, setAgent] = useState<Agent | null>(null)
  const [draft, setDraft] = useState<Draft | null>(id ? null : BLANK)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<AgentOptions>('/agents/options').then(setOptions).catch(() => setError('Could not load the form'))
    if (id)
      api<Agent>(`/agents/${id}`)
        .then((a) => {
          setAgent(a)
          setDraft({ ...a, apiKey: '' })
        })
        .catch(() => setError('Agent not found'))
  }, [id])

  if (!draft || !options) return error ? <ErrorLine>{error}</ErrorLine> : <Loading />
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch })
  const models = options.providers.find((p) => p.id === draft.provider)?.models ?? []

  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    const { apiKey, ...rest } = draft!
    try {
      const saved = await api<Agent>(id ? `/agents/${id}` : '/agents', { method: id ? 'PATCH' : 'POST', body: { ...rest, ...(apiKey.trim() && { apiKey: apiKey.trim() }) } })
      if (!id) navigate(`/agents/${saved.id}`, { replace: true })
      else {
        setAgent(saved)
        setDraft({ ...saved, apiKey: '' })
        setNotice('Saved.')
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the agent')
    } finally {
      setBusy(false)
    }
  }

  async function check() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await api<{ ok: boolean; reply: string }>(`/agents/${id}/check`, { method: 'POST' })
      if (res.ok) setNotice(`It answered: “${res.reply}”. The key and model work.`)
      else setError(`It didn’t answer: ${res.reply}`)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!confirm(`Remove ${agent!.name}? Its key is deleted with it.`)) return
    await api(`/agents/${id}`, { method: 'DELETE' })
    navigate('/agents')
  }

  return (
    <section className="narrow">
      <RecordHeader
        back={{ to: '/agents', label: 'AI agents' }}
        title={agent?.name ?? 'New agent'}
        meta={agent ? `Key ${agent.apiKeyHint}, changed ${formatDate(agent.updatedAt)}` : undefined}
        actions={
          agent && (
            <>
              <button type="button" className="secondary" disabled={busy} onClick={() => void check()}>
                Check connection
              </button>
              <button type="button" className="secondary" disabled={busy} onClick={() => void remove()}>
                Remove
              </button>
            </>
          )
        }
      />
      {!options.keysStorable && (
        <p className="callout">The server can’t store API keys yet: set SECRETS_KEY in its environment (see the README), then come back.</p>
      )}
      <form className="form" onSubmit={save}>
        <label>
          Name
          <input required minLength={2} maxLength={60} value={draft.name} placeholder="Ask IT" onChange={(e) => set({ name: e.target.value })} />
          <span className="muted small">What people see on the chat button.</span>
        </label>
        <label>
          Provider
          <select
            value={draft.provider}
            onChange={(e) => {
              const provider = e.target.value as AiProvider
              set({ provider, model: options.providers.find((p) => p.id === provider)?.models[0] ?? '' })
            }}
          >
            {options.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {PROVIDER_LABEL[p.id]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Model
          <input required list="agent-models" value={draft.model} onChange={(e) => set({ model: e.target.value })} />
          <datalist id="agent-models">
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
          <span className="muted small">Any model id the provider offers; the list has suggestions.</span>
        </label>
        <label>
          API key
          <input
            type="password"
            autoComplete="off"
            required={!id}
            minLength={10}
            value={draft.apiKey}
            placeholder={agent ? `Keep the saved key (${agent.apiKeyHint})` : 'From the provider’s console'}
            onChange={(e) => set({ apiKey: e.target.value })}
          />
          <span className="muted small">Stored encrypted and never shown again. Usage is billed to this key’s account.</span>
        </label>

        <fieldset className="logo-field">
          <legend>What it may do</legend>
          <span className="muted small">Every tool acts as the person chatting, with their access. With none, it only answers from what it knows.</span>
          {options.tools.map((t) => (
            <label key={t.id} className="check">
              <input
                type="checkbox"
                checked={draft.tools.includes(t.id)}
                onChange={(e) => set({ tools: e.target.checked ? [...draft.tools, t.id] : draft.tools.filter((x) => x !== t.id) })}
              />
              {t.label}
              {t.write && <span className="tag">Changes tickets</span>}
            </label>
          ))}
        </fieldset>

        <label>
          Chat
          <select value={draft.chat} onChange={(e) => set({ chat: e.target.value as Draft['chat'] })}>
            <option value="everyone">Everyone can chat with it, in the portal and the desk</option>
            <option value="staff">Only agents, managers and admins can chat with it</option>
            <option value="off">Nobody chats with it</option>
          </select>
        </label>
        <label>
          Instructions
          <textarea
            rows={5}
            maxLength={4000}
            value={draft.instructions}
            placeholder="Answer in English and Hindi. For laptop problems, ask for the asset tag first."
            onChange={(e) => set({ instructions: e.target.value })}
          />
          <span className="muted small">Added to what FlowDesk already tells it: who it’s talking to, and to confirm before changing anything.</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          On
        </label>
        <Notice error={error} notice={notice} />
        <div className="actions">
          <button type="submit" disabled={busy || !options.keysStorable}>
            {busy ? 'Saving…' : id ? 'Save changes' : 'Add agent'}
          </button>
        </div>
      </form>
    </section>
  )
}
