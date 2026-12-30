import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { Pin, PinOff, X } from 'lucide-react'
import { AgentDeskMark } from './Logo'
import { ServiceNotices } from './ServiceNotices'
import { ResizeHandle } from './ResizeHandle'
import { api, type User } from './api'
import { setAgentPanel, useAgentPanel } from './agentPanelState'
import { askAgent, CHAT_ICON, ChatInput, doProposal, markProposal, matchTopics, MessageBubble, useScrollToEnd, type AgentSessionRef, type ChatMessage } from './ChatThread'
import { endAgentSession, useEndSessionsOnLeave } from './agentSessions'
import type { TopicSummary } from './pages/topicTypes'
import { useTopicRun } from './topicRun'

const DESK_PATHS = { ticket: (n: string) => `/tickets/${n}`, article: (s: string) => `/kb/${s}` }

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
  const [topics, setTopics] = useState<TopicSummary[]>([])
  const [busy, setBusy] = useState(false)
  const admin = user.roles.includes('admin')
  const run = useTopicRun('desk', DESK_PATHS)
  // Each agent's conversation is recorded as a session of its own.
  const sessions = useRef<Record<string, AgentSessionRef>>({})
  const sessionFor = (key: string) => (sessions.current[key] ??= {})
  useEndSessionsOnLeave(() => Object.values(sessions.current))

  useEffect(() => {
    if (!open || agents) return
    api<TopicSummary[]>('/topics/available?where=desk')
      .then(setTopics)
      .catch(() => setTopics([]))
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

  // One conversation per agent; with no AI agent, one for topics.
  const thread = agentId || 'topics'
  const messages = threads[thread] ?? []
  const end = useScrollToEnd([messages.length, busy, open])
  const agent = agents?.find((a) => a.id === agentId)
  const say = (...next: ChatMessage[]) => setThreads((t) => ({ ...t, [thread]: [...(t[thread] ?? []), ...next] }))

  async function work(job: () => Promise<void>) {
    setBusy(true)
    try {
      await job()
    } finally {
      setBusy(false)
    }
  }

  function startTopic(topic: TopicSummary) {
    say({ role: 'user', content: topic.name })
    void work(async () => say(...(await run.start(topic))))
  }

  function send(text: string) {
    const history: ChatMessage[] = [...messages, { role: 'user', content: text }]
    say(history.at(-1)!)
    void work(async () => {
      if (run.active?.waiting) return say(...(await run.answer(text)))
      const matches = matchTopics(text, topics)
      if (matches.length) return say({ role: 'assistant', content: 'I can walk you through this:', topics: matches })
      if (agent) return say(await askAgent(agent.id, history, undefined, topics, sessionFor(thread)))
      say({ role: 'assistant', content: 'I can only run topics here: pick one below.', topics })
    })
  }

  function propose(at: number, index: number, go: boolean) {
    const proposal = messages[at]?.proposals?.[index]
    if (!proposal || !agent) return
    if (!go) return setThreads((t) => ({ ...t, [thread]: markProposal(t[thread] ?? [], at, index, 'left') }))
    void work(async () => {
      const answer = await doProposal(agent.id, proposal, undefined, sessionFor(thread))
      setThreads((t) => ({ ...t, [thread]: [...markProposal(t[thread] ?? [], at, index, answer.failed ? undefined : 'did'), answer] }))
    })
  }

  function reset() {
    run.stop()
    endAgentSession(sessionFor(thread))
    setThreads((t) => ({ ...t, [thread]: [] }))
  }

  const idle = !busy && !run.active && (messages.length === 0 || messages.at(-1)?.role === 'assistant')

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

      {open && <ServiceNotices compact />}
      {agents === null ? (
        <p className="agent-panel-note">Loading…</p>
      ) : agents.length === 0 && topics.length === 0 ? (
        <div className="agent-panel-note">
          <AgentDeskMark size={36} />
          <p>No AI agent or topic is switched on for the desk yet.</p>
          {admin ? (
            <p>
              <Link to="/agents/new">Add Claude, ChatGPT or Gemini</Link> with your own API key, or <Link to="/topics/new">design a topic</Link> that walks
              people through a task.
            </p>
          ) : (
            <p>Ask an admin to add one under Administration.</p>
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
                {agent
                  ? `Ask ${agent.name} to find a ticket, sum one up, draft a reply or look something up in the help articles. It acts as you, and changes something only when you click. It’s AI: check what matters.`
                  : 'Pick a topic to walk through a task, step by step.'}
              </p>
            )}
            {messages.map((m, i) => (
              <MessageBubble key={i} message={m} live={i === messages.length - 1 && !busy} busy={busy} onTopic={startTopic} onChoice={send} onProposal={(index, go) => propose(i, index, go)} />
            ))}
            {busy && <p className="chat-thinking">{run.active ? run.active.topic.name : (agent?.name ?? 'It')} is working…</p>}
            {idle && topics.length > 0 && (
              <div className="va-choices topic-offers" role="group" aria-label="Topics">
                {topics.map((t) => (
                  <button key={t.id} className="secondary topic-chip" title={t.description || undefined} onClick={() => startTopic(t)}>
                    {t.name}
                  </button>
                ))}
              </div>
            )}
            <div ref={end} />
          </div>
          {(messages.length > 0 || run.active) && (
            <button className="link-button agent-panel-clear" onClick={reset}>
              {run.active ? `Leave ${run.active.topic.name}` : 'New conversation'}
            </button>
          )}
          <ChatInput
            busy={busy}
            onSend={send}
            autoFocus={open}
            placeholder={run.active?.waiting ? 'Type your answer' : agent ? `Message ${agent.name}` : 'Type a topic, or pick one'}
          />
        </>
      )}
    </aside>
  )
}
