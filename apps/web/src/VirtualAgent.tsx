import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { X } from 'lucide-react'
import { AgentDeskMark } from './Logo'
import { api, STATUS_LABEL, type KbArticleSummary, type Page, type TicketListItem, type User } from './api'
import { askAgent, CHAT_ICON, ChatInput, MessageBubble, useScrollToEnd, type ChatMessage } from './ChatThread'

export interface VirtualAgentInfo {
  enabled: boolean
  name: string
  greeting: string
  agentId: string | null
  /** The AI agent answering free text, when one is set and switched on. */
  ai: { id: string; name: string; tools: string[] } | null
}

const OPEN = 'new,pending_approval,assigned,in_progress,on_hold'

/** A turn in the conversation: plain chat, or the guided agent's links and choices. */
interface Turn extends ChatMessage {
  links?: { to: string; label: string; note?: string }[]
}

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
 * AgentDesk, the portal's helper. Without AI it is guided: choices, help-article search and your tickets.
 * With an AI agent set by an admin, free text goes to that agent, which acts as the person chatting.
 */
export function VirtualAgent({ user }: { user: User }) {
  const [info, setInfo] = useState<VirtualAgentInfo | null>(null)
  const [open, setOpen] = useState(false)
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const location = useLocation()
  const end = useScrollToEnd([turns.length, busy, open])
  const firstName = user.name.split(' ')[0] ?? user.name

  useEffect(() => {
    api<VirtualAgentInfo>('/virtual-agent')
      .then(setInfo)
      .catch(() => setInfo(null))
  }, [])

  // Following one of its links closes the panel.
  useEffect(() => setOpen(false), [location.pathname])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  if (!info?.enabled) return null
  const greeting = info.greeting.trim() || defaultGreeting(info, firstName)
  const say = (...next: Turn[]) => setTurns((t) => [...t, ...next])

  async function choose(choice: Choice) {
    const label = CHOICES.find((c) => c.id === choice)!.label
    say({ role: 'user', content: label })
    if (choice === 'report') say({ role: 'assistant', content: 'Tell me what happened on the form and the desk takes it from there.', links: [{ to: '/portal/report', label: 'Report an incident' }] })
    if (choice === 'request') say({ role: 'assistant', content: 'Pick what you need from the catalogue.', links: [{ to: '/portal/request', label: 'Request something' }] })
    if (choice === 'article') say({ role: 'assistant', content: 'Describe it in a few words, like “VPN keeps dropping”, and I’ll look.' })
    if (choice === 'tickets') {
      setBusy(true)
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
      setBusy(false)
    }
  }

  async function send(text: string) {
    const asked: Turn = { role: 'user', content: text }
    const history = [...turns, asked]
    setTurns(history)
    setBusy(true)
    if (info?.ai) {
      // The AI sees the conversation without the guided links.
      say(await askAgent(info.ai.id, [{ role: 'assistant', content: greeting }, ...history], 'virtual-agent'))
    } else {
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
    }
    setBusy(false)
  }

  const showChoices = !busy && (turns.length === 0 || turns.at(-1)?.role === 'assistant')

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
            <button className="icon-button" aria-label={`Close ${info.name}`} onClick={() => setOpen(false)}>
              <X {...CHAT_ICON} />
            </button>
          </header>
          <div className="chat-log" aria-live="polite">
            <MessageBubble message={{ role: 'assistant', content: greeting }} />
            {turns.map((t, i) => (
              <div key={i} className="va-turn">
                <MessageBubble message={t} />
                {t.links && (
                  <ul className="va-links">
                    {t.links.map((l) => (
                      <li key={l.to + l.label}>
                        <Link to={l.to}>{l.label}</Link>
                        {l.note && <span className="muted"> {l.note}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
            {busy && <p className="chat-thinking">{info.name} is working…</p>}
            {showChoices && (
              <div className="va-choices" role="group" aria-label="Choose">
                {CHOICES.map((c) => (
                  <button key={c.id} className="secondary" onClick={() => choose(c.id)}>
                    {c.label}
                  </button>
                ))}
              </div>
            )}
            <div ref={end} />
          </div>
          <ChatInput busy={busy} onSend={send} autoFocus placeholder={info.ai ? 'Type a message' : 'Describe the problem'} />
          {info.ai && <p className="chat-foot">AI answers, acting as you. Check what matters.</p>}
        </section>
      )}
    </>
  )
}
