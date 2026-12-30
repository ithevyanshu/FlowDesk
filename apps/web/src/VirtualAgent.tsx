import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { X } from 'lucide-react'
import { api, STATUS_LABEL, type KbArticleSummary, type Page, type TicketListItem, type User } from './api'
import { askAgent, CHAT_ICON, ChatInput, doProposal, markProposal, matchTopics, MessageBubble, useScrollToEnd, type AgentSessionRef, type ChatMessage } from './ChatThread'
import { useEndSessionsOnLeave } from './agentSessions'
import { ServiceNotices } from './ServiceNotices'
import { AgentDeskMark } from './Logo'
import type { TopicSummary } from './pages/topicTypes'
import { useTopicRun } from './topicRun'

export interface VirtualAgentInfo {
  enabled: boolean
  name: string
  greeting: string
  agentId: string | null
  /** The AI agent answering free text, when one is set and switched on. */
  ai: { id: string; name: string; tools: string[] } | null
}

const OPEN = 'new,pending_approval,assigned,in_progress,on_hold'
const PORTAL_PATHS = { ticket: (n: string) => `/portal/tickets/${n}`, article: (s: string) => `/portal/kb/${s}` }

type Choice = 'report' | 'request' | 'tickets' | 'article'
const CHOICES: { id: Choice; label: string }[] = [
  { id: 'report', label: 'Something’s broken' },
  { id: 'request', label: 'Request something' },
  { id: 'tickets', label: 'Check my tickets' },
  { id: 'article', label: 'Find a help article' },
]

export function defaultGreeting(info: Pick<VirtualAgentInfo, 'name' | 'ai'>, firstName: string) {
  return info.ai
    ? `Hi ${firstName}, I’m ${info.name}. Tell me what’s going on, or pick one below. I can look things up, check your tickets and raise one for you.`
    : `Hi ${firstName}, I’m ${info.name}. Pick one below, or describe the problem and I’ll find help articles for it.`
}

/**
 * AgentDesk, the portal's helper. Without AI it is guided: choices, topics, help-article search
 * and your tickets. With an AI agent set by an admin, free text goes to that agent, which acts as
 * the person chatting and can offer a topic. Topics run step by step, as the person chatting.
 */
export function VirtualAgent({ user }: { user: User }) {
  const [info, setInfo] = useState<VirtualAgentInfo | null>(null)
  const [topics, setTopics] = useState<TopicSummary[]>([])
  const [open, setOpen] = useState(false)
  const [turns, setTurns] = useState<ChatMessage[]>([])
  const [busy, setBusy] = useState(false)
  const location = useLocation()
  const run = useTopicRun('portal', PORTAL_PATHS)
  const end = useScrollToEnd([turns.length, busy, open])
  // The conversation with its AI is recorded as one session, ended when the page is left.
  const session = useRef<AgentSessionRef>({})
  useEndSessionsOnLeave(() => [session.current])
  const firstName = user.name.split(' ')[0] ?? user.name

  useEffect(() => {
    api<VirtualAgentInfo>('/virtual-agent')
      .then(setInfo)
      .catch(() => setInfo(null))
    api<TopicSummary[]>('/topics/available?where=portal')
      .then(setTopics)
      .catch(() => setTopics([]))
  }, [])

  // Following one of its links closes the panel.
  useEffect(() => {
    setOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  if (!info?.enabled) return null
  const greeting = info.greeting.trim() || defaultGreeting(info, firstName)
  const say = (...next: ChatMessage[]) => setTurns((t) => [...t, ...next])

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

  function leaveTopic() {
    run.stop()
    say({ role: 'assistant', content: 'Left the topic. What else can I help with?' })
  }

  function choose(choice: Choice) {
    run.stop()
    const label = CHOICES.find((c) => c.id === choice)!.label
    say({ role: 'user', content: label })
    if (choice === 'report') say({ role: 'assistant', content: 'Tell me what happened on the form and the desk takes it from there.', links: [{ to: '/portal/report', label: 'Report an incident' }] })
    if (choice === 'request') say({ role: 'assistant', content: 'Pick what you need from the catalogue.', links: [{ to: '/portal/request', label: 'Request something' }] })
    if (choice === 'article') say({ role: 'assistant', content: 'Describe it in a few words, like “VPN keeps dropping”, and I’ll look.' })
    if (choice === 'tickets')
      void work(async () => {
        try {
          const page = await api<Page<TicketListItem>>(`/tickets?${new URLSearchParams({ requester: 'me', status: OPEN, pageSize: '5' })}`)
          say(
            page.items.length
              ? {
                  role: 'assistant',
                  content: page.total > page.items.length ? `You have ${page.total} open tickets. The latest:` : 'Your open tickets:',
                  links: [
                    ...page.items.map((t) => ({ to: `/portal/tickets/${t.number}`, label: `${t.number} ${t.title}`, note: STATUS_LABEL[t.status] })),
                    { to: '/portal/tickets', label: 'All your tickets' },
                  ],
                }
              : { role: 'assistant', content: 'You have no open tickets.', links: [{ to: '/portal/tickets?show=closed', label: 'See closed ones' }] },
          )
        } catch {
          say({ role: 'assistant', content: 'I couldn’t load your tickets. Try again.', failed: true })
        }
      })
  }

  function send(text: string) {
    const asked: ChatMessage = { role: 'user', content: text }
    const history = [...turns, asked]
    setTurns(history)
    void work(async () => {
      // A topic waiting on an answer takes what was typed.
      if (run.active?.waiting) return say(...(await run.answer(text)))
      const matches = matchTopics(text, topics)
      if (matches.length) return say({ role: 'assistant', content: 'I can walk you through this:', topics: matches })
      if (info?.ai) return say(await askAgent(info.ai.id, [{ role: 'assistant', content: greeting }, ...history], 'virtual-agent', topics, session.current))
      let articles: KbArticleSummary[] = []
      try {
        articles = (await api<KbArticleSummary[]>(`/kb/articles?${new URLSearchParams({ q: text })}`)).slice(0, 3)
      } catch {
        /* falls through to the ticket offer */
      }
      const raise = { to: `/portal/report?${new URLSearchParams({ title: text.slice(0, 200) })}`, label: articles.length ? 'Still stuck? Report it' : 'Report it to the desk' }
      say({
        role: 'assistant',
        content: articles.length ? 'These might help:' : 'I found no help article for that. The desk can look into it.',
        links: [...articles.map((a) => ({ to: `/portal/kb/${a.slug}`, label: a.title })), raise],
      })
    })
  }

  function propose(at: number, index: number, go: boolean) {
    const proposal = turns[at]?.proposals?.[index]
    const agent = info?.ai
    if (!proposal || !agent) return
    if (!go) return setTurns((t) => markProposal(t, at, index, 'left'))
    void work(async () => {
      const answer = await doProposal(agent.id, proposal, 'virtual-agent', session.current)
      setTurns((t) => [...markProposal(t, at, index, answer.failed ? undefined : 'did'), answer])
    })
  }

  const last = turns.at(-1)
  const idle = !busy && !run.active && (turns.length === 0 || last?.role === 'assistant')

  return (
    <>
      {!open && (
        <button className="chat-launcher" onClick={() => setOpen(true)} aria-haspopup="dialog">
          <AgentDeskMark size={24} inverse />
          {info.name}
        </button>
      )}
      {open && (
        <section className="chat-panel" role="dialog" aria-label={info.name}>
          <header className="chat-head">
            <span className="chat-title">
              <AgentDeskMark size={22} />
              <strong>{info.name}</strong>
            </span>
            {run.active && (
              <button className="link-button chat-leave" onClick={leaveTopic}>
                Leave topic
              </button>
            )}
            <button className="icon-button" aria-label={`Close ${info.name}`} onClick={() => setOpen(false)}>
              <X {...CHAT_ICON} />
            </button>
          </header>
          <div className="chat-log" aria-live="polite">
            <MessageBubble message={{ role: 'assistant', content: greeting }} />
            <ServiceNotices compact />
            {turns.map((t, i) => (
              <MessageBubble key={i} message={t} live={i === turns.length - 1 && !busy} busy={busy} onTopic={startTopic} onChoice={send} onProposal={(index, go) => propose(i, index, go)} />
            ))}
            {busy && <p className="chat-thinking">{info.name} is working…</p>}
            {idle && (
              <div className="va-choices" role="group" aria-label="Choose">
                {CHOICES.map((c) => (
                  <button key={c.id} className="secondary" onClick={() => choose(c.id)}>
                    {c.label}
                  </button>
                ))}
                {topics.slice(0, 6).map((t) => (
                  <button key={t.id} className="secondary topic-chip" title={t.description || undefined} onClick={() => startTopic(t)}>
                    {t.name}
                  </button>
                ))}
              </div>
            )}
            <div ref={end} />
          </div>
          <ChatInput
            busy={busy}
            onSend={send}
            autoFocus
            placeholder={run.active?.waiting ? 'Type your answer' : info.ai ? 'Type a message' : 'Describe the problem'}
          />
          {info.ai && <p className="chat-foot">AI answers. It changes something only when you click. Check what matters.</p>}
        </section>
      )}
    </>
  )
}
