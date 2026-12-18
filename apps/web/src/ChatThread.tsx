import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Send } from 'lucide-react'
import { api, ApiError } from './api'
import { Markdown } from './Markdown'
import { ServiceNotices } from './ServiceNotices'
import type { TopicSummary } from './pages/topicTypes'

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  /** What the agent did on the way to this answer. */
  actions?: { tool: string; label: string }[]
  failed?: boolean
  /** Tickets, articles and pages it points at. */
  links?: { to: string; label: string; note?: string }[]
  /** Topics it offers to walk through. */
  topics?: TopicSummary[]
  /** Answers to pick from, for the question it just asked. */
  choices?: string[]
  /** Trouble it points at, by notice, each with a button to join its incident. */
  notices?: string[]
}

export const CHAT_ICON = { size: 18, strokeWidth: 1.75, 'aria-hidden': true } as const

/** Holds the id of the session a conversation is recorded under, between turns. */
export interface AgentSessionRef {
  current?: string
}

/**
 * Sends a conversation to an AI agent and returns its answer as a message, with any topic it picked.
 * With `session`, the turn is recorded under that session (the first answer starts one).
 */
export async function askAgent(
  agentId: string,
  history: ChatMessage[],
  via?: 'virtual-agent',
  topics: TopicSummary[] = [],
  session?: AgentSessionRef,
): Promise<ChatMessage> {
  try {
    const res = await api<{ reply: string; actions: ChatMessage['actions']; sessionId?: string }>(`/agents/${agentId}/chat`, {
      body: {
        messages: history.filter((m) => !m.failed && m.content).slice(-40).map(({ role, content }) => ({ role, content })),
        ...(via && { via }),
        ...(session?.current && { sessionId: session.current }),
        page: window.location.pathname.slice(0, 300),
      },
    })
    if (session && res.sessionId) session.current = res.sessionId
    // The agent marks a topic that fits with [[topic:<id>]]; it becomes a button.
    const picked = [...res.reply.matchAll(/\[\[topic:([0-9a-f-]{36})\]\]/g)].map((m) => m[1])
    const offers = topics.filter((t) => picked.includes(t.id))
    // ...and a notice about something broken with [[notice:<id>]].
    const notices = [...res.reply.matchAll(/\[\[notice:([0-9a-f-]{36})\]\]/g)].map((m) => m[1])
    const content = res.reply.replace(/\s*\[\[(topic|notice):[^\]]*\]\]/g, '').trim()
    return { role: 'assistant', content: content || '(No answer)', actions: res.actions, ...(offers.length && { topics: offers }), ...(notices.length && { notices }) }
  } catch (e) {
    if (session && e instanceof ApiError && typeof e.data.sessionId === 'string') session.current = e.data.sessionId
    return { role: 'assistant', content: e instanceof ApiError ? e.message : 'Something went wrong. Try again.', failed: true }
  }
}

/** Topics whose keywords appear in what was typed. */
export function matchTopics(text: string, topics: TopicSummary[]) {
  const said = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
  return topics.filter((t) => t.keywords.some((k) => said.includes(` ${k.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `)))
}

/**
 * A message, with its links, topic offers and answer buttons. Buttons only work on the newest
 * message (`live`), so an old question can't be answered twice.
 */
export function MessageBubble({
  message,
  live = false,
  onTopic,
  onChoice,
}: {
  message: ChatMessage
  live?: boolean
  onTopic?: (topic: TopicSummary) => void
  onChoice?: (choice: string) => void
}) {
  return (
    <div className={`chat-turn ${message.role}`}>
      {message.content && (
        <div className={`chat-msg ${message.role}${message.failed ? ' failed' : ''}`}>
          {message.actions && message.actions.length > 0 && <p className="chat-actions">Used: {[...new Set(message.actions.map((a) => a.label))].join('; ')}</p>}
          {message.role === 'assistant' && !message.failed ? <Markdown source={message.content} /> : <p className="prewrap">{message.content}</p>}
        </div>
      )}
      {message.notices && message.notices.length > 0 && <ServiceNotices only={message.notices} compact />}
      {message.links && message.links.length > 0 && (
        <ul className="va-links">
          {message.links.map((l) => (
            <li key={l.to + l.label}>
              <Link to={l.to}>{l.label}</Link>
              {l.note && <span className="muted"> {l.note}</span>}
            </li>
          ))}
        </ul>
      )}
      {live && message.choices && message.choices.length > 0 && onChoice && (
        <div className="va-choices" role="group" aria-label="Answer">
          {message.choices.map((c) => (
            <button key={c} className="secondary" onClick={() => onChoice(c)}>
              {c}
            </button>
          ))}
        </div>
      )}
      {message.topics && message.topics.length > 0 && onTopic && (
        <div className="va-choices topic-offers" role="group" aria-label="Topics">
          {message.topics.map((t) => (
            <button key={t.id} className="secondary topic-chip" disabled={!live} title={t.description || undefined} onClick={() => onTopic(t)}>
              {t.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The message box: Enter sends, Shift+Enter adds a line. */
export function ChatInput({ busy, onSend, placeholder = 'Type a message', autoFocus }: { busy: boolean; onSend: (text: string) => void; placeholder?: string; autoFocus?: boolean }) {
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (autoFocus) input.current?.focus()
  }, [autoFocus])
  useEffect(() => {
    if (!busy && autoFocus) input.current?.focus()
  }, [busy, autoFocus])

  function submit(event?: FormEvent) {
    event?.preventDefault()
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    onSend(text)
  }

  return (
    <form className="chat-input" onSubmit={submit}>
      <textarea
        ref={input}
        rows={2}
        maxLength={8000}
        value={draft}
        placeholder={placeholder}
        aria-label="Message"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            submit()
          }
        }}
      />
      <button type="submit" className="icon-button" aria-label="Send" disabled={busy || !draft.trim()}>
        <Send {...CHAT_ICON} />
      </button>
    </form>
  )
}

/** Keeps the newest message in view. */
export function useScrollToEnd(deps: unknown[]) {
  const end = useRef<HTMLDivElement>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Not returned: browsers now give back a Promise, and React would take it for a clean-up.
    void end.current?.scrollIntoView({ block: 'end' })
  }, deps)
  return end
}
