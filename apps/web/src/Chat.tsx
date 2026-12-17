import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Bot, Send, X } from 'lucide-react'
import { api, ApiError } from './api'
import { Markdown } from './Markdown'

interface Available {
  id: string
  name: string
  provider: string
  tools: string[]
}
interface Message {
  role: 'user' | 'assistant'
  content: string
  /** What the agent did on the way to this answer. */
  actions?: { tool: string; label: string }[]
  failed?: boolean
}

const ICON = { size: 18, strokeWidth: 1.75, 'aria-hidden': true } as const

/**
 * The chat button and panel: the AI agents an admin made available to this person
 * (Administration, AI agents). Hidden when there are none.
 */
export function ChatLauncher() {
  const [agents, setAgents] = useState<Available[]>([])
  const [open, setOpen] = useState(false)
  const [agentId, setAgentId] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api<Available[]>('/agents/available')
      .then((list) => {
        setAgents(list)
        setAgentId((id) => id || list[0]?.id || '')
      })
      .catch(() => setAgents([]))
  }, [])

  useEffect(() => {
    if (!open) return
    input.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [messages, busy])

  const agent = agents.find((a) => a.id === agentId) ?? agents[0]
  if (!agent) return null

  async function send(event?: FormEvent) {
    event?.preventDefault()
    const text = draft.trim()
    if (!text || busy) return
    const history: Message[] = [...messages.filter((m) => !m.failed), { role: 'user', content: text }]
    setMessages(history)
    setDraft('')
    setBusy(true)
    try {
      const res = await api<{ reply: string; actions: Message['actions'] }>(`/agents/${agent!.id}/chat`, {
        body: { messages: history.slice(-40).map(({ role, content }) => ({ role, content })) },
      })
      setMessages([...history, { role: 'assistant', content: res.reply || '(No answer)', actions: res.actions }])
    } catch (e) {
      setMessages([...history, { role: 'assistant', content: e instanceof ApiError ? e.message : 'Something went wrong. Try again.', failed: true }])
    } finally {
      setBusy(false)
      input.current?.focus()
    }
  }

  return (
    <>
      {!open && (
        <button type="button" className="chat-launcher" onClick={() => setOpen(true)} aria-haspopup="dialog">
          <Bot {...ICON} />
          {agent.name}
        </button>
      )}
      {open && (
        <div className="chat-panel" role="dialog" aria-label={`Chat with ${agent.name}`}>
          <header className="chat-head">
            {agents.length > 1 ? (
              <select
                aria-label="Assistant"
                value={agent.id}
                onChange={(e) => {
                  setAgentId(e.target.value)
                  setMessages([])
                }}
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : (
              <strong>{agent.name}</strong>
            )}
            {messages.length > 0 && (
              <button type="button" className="link-button" onClick={() => setMessages([])}>
                New chat
              </button>
            )}
            <button type="button" className="icon-button" aria-label="Close chat" onClick={() => setOpen(false)}>
              <X {...ICON} />
            </button>
          </header>
          <div className="chat-log" aria-live="polite">
            {messages.length === 0 && (
              <p className="muted small">
                {agent.tools.length
                  ? 'Ask a question, or about one of your tickets. It acts as you, and asks before changing anything.'
                  : 'Ask a question.'}{' '}
                It’s AI: check what matters.
              </p>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`chat-msg ${m.role}${m.failed ? ' failed' : ''}`}>
                {m.actions && m.actions.length > 0 && (
                  <p className="chat-actions">Used: {[...new Set(m.actions.map((a) => a.label))].join('; ')}</p>
                )}
                {m.role === 'assistant' && !m.failed ? <Markdown source={m.content} /> : <p className="prewrap">{m.content}</p>}
              </div>
            ))}
            {busy && <p className="muted small">{agent.name} is thinking…</p>}
            <div ref={end} />
          </div>
          <form className="chat-input" onSubmit={send}>
            <textarea
              ref={input}
              rows={2}
              maxLength={8000}
              value={draft}
              placeholder="Type a message"
              aria-label="Message"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <button type="submit" className="icon-button" aria-label="Send" disabled={busy || !draft.trim()}>
              <Send {...ICON} />
            </button>
          </form>
        </div>
      )}
    </>
  )
}
