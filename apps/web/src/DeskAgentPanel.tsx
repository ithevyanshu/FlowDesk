import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { Pin, PinOff, X } from 'lucide-react'
import { AgentDeskMark } from './Logo'
import { ResizeHandle } from './ResizeHandle'
import { api, type User } from './api'
import { setAgentPanel, useAgentPanel } from './agentPanelState'
import { askAgent, CHAT_ICON, ChatInput, MessageBubble, useScrollToEnd, type ChatMessage } from './ChatThread'

interface AvailableAgent {
  id: string
  name: string
  tools: string[]
}

/** The top bar's button, left of the account menu: opens and closes the Agent Panel. */
export function AgentPanelToggle() {
  const { open } = useAgentPanel()
  return (
    <button
      className={`icon-button panel-toggle${open ? ' on' : ''}`}
      aria-label={open ? 'Close the Agent Panel' : 'Open the Agent Panel'}
      aria-pressed={open}
      aria-controls="agent-panel"
      title="Agent Panel"
      onClick={() => setAgentPanel({ open: !open })}
    >
      <AgentDeskMark size={24} />
    </button>
  )
}

/**
 * The desk's Agent Panel: chat with the workspace's AI agents.
 * Unpinned, it drops down from its button and closes on a click outside; pinned, it docks to the
 * right and the page makes room. It stays mounted while closed, so the conversation survives a toggle.
 */
export function AgentPanel({ user }: { user: User }) {
  const { open, pinned } = useAgentPanel()
  const [agents, setAgents] = useState<AvailableAgent[] | null>(null)
  const [agentId, setAgentId] = useState('')
  const [threads, setThreads] = useState<Record<string, ChatMessage[]>>({})
  const [busy, setBusy] = useState(false)
  const admin = user.roles.includes('admin')

  useEffect(() => {
    if (!open || agents) return
    api<AvailableAgent[]>('/agents/available')
      .then((list) => {
        setAgents(list)
        setAgentId((id) => id || list[0]?.id || '')
      })
      .catch(() => setAgents([]))
  }, [open, agents])

  // As a dropdown: drop from under the top bar at the screen's right edge, and close on Escape or a click outside.
  const panel = useRef<HTMLElement>(null)
  const [anchor, setAnchor] = useState<CSSProperties>({})
  const dropdown = open && !pinned
  useLayoutEffect(() => {
    if (!dropdown) return
    const place = () => {
      const button = document.querySelector('.panel-toggle')?.getBoundingClientRect()
      if (button) setAnchor({ top: button.bottom + 8, right: window.innerWidth < 640 ? 8 : 16 })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [dropdown])
  useEffect(() => {
    if (!dropdown) return
    const close = () => {
      setAgentPanel({ open: false })
      document.querySelector<HTMLElement>('.panel-toggle')?.focus()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element
      if (!panel.current?.contains(target) && !target.closest('.panel-toggle')) setAgentPanel({ open: false })
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onClick)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onClick)
    }
  }, [dropdown])

  const messages = threads[agentId] ?? []
  const end = useScrollToEnd([messages.length, busy, open])
  const agent = agents?.find((a) => a.id === agentId)

  async function send(text: string) {
    if (!agent) return
    const history: ChatMessage[] = [...messages, { role: 'user', content: text }]
    setThreads((t) => ({ ...t, [agent.id]: history }))
    setBusy(true)
    const answer = await askAgent(agent.id, history)
    setThreads((t) => ({ ...t, [agent.id]: [...history, answer] }))
    setBusy(false)
  }

  return (
    <aside ref={panel} id="agent-panel" className={`agent-panel${pinned ? ' pinned' : ' dropdown'}`} style={pinned ? undefined : anchor} aria-label="Agent Panel" hidden={!open}>
      {pinned && <ResizeHandle side="agent" label="Resize the Agent Panel" />}
      <header className="agent-panel-head">
        <h2>Agent Panel</h2>
        <button
          className="icon-button"
          aria-label={pinned ? 'Unpin: show as a dropdown' : 'Pin to the right side'}
          title={pinned ? 'Unpin' : 'Pin to the right'}
          aria-pressed={pinned}
          onClick={() => setAgentPanel({ pinned: !pinned })}
        >
          {pinned ? <PinOff {...CHAT_ICON} /> : <Pin {...CHAT_ICON} />}
        </button>
        <button className="icon-button" aria-label="Close the Agent Panel" onClick={() => setAgentPanel({ open: false })}>
          <X {...CHAT_ICON} />
        </button>
      </header>

      {agents === null ? (
        <p className="agent-panel-note">Loading…</p>
      ) : agents.length === 0 ? (
        <div className="agent-panel-note">
          <AgentDeskMark size={36} />
          <p>No AI agent is switched on for the desk yet.</p>
          {admin ? (
            <p>
              <Link to="/agents/new">Add Claude, ChatGPT or Gemini</Link> with your own API key, and set it to chat with staff or everyone.
            </p>
          ) : (
            <p>Ask an admin to add one under Administration, AI agents.</p>
          )}
        </div>
      ) : (
        <>
          {agents.length > 1 && (
            <label className="agent-panel-pick">
              <span className="visually-hidden">Agent</span>
              <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="chat-log" aria-live="polite">
            {messages.length === 0 && (
              <p className="chat-intro">
                Ask {agent?.name} to find a ticket, sum one up, draft a reply or look something up in the help articles. It acts as you, and asks
                before changing anything. It’s AI: check what matters.
              </p>
            )}
            {messages.map((m, i) => (
              <MessageBubble key={i} message={m} />
            ))}
            {busy && <p className="chat-thinking">{agent?.name} is working…</p>}
            <div ref={end} />
          </div>
          {messages.length > 0 && (
            <button className="link-button agent-panel-clear" onClick={() => setThreads((t) => ({ ...t, [agentId]: [] }))}>
              New conversation
            </button>
          )}
          <ChatInput busy={busy} onSend={send} autoFocus={open} placeholder={`Message ${agent?.name ?? ''}`} />
        </>
      )}
    </aside>
  )
}
