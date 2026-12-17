import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Send } from 'lucide-react'
import { api, ApiError } from './api'
import { Markdown } from './Markdown'

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  /** What the agent did on the way to this answer. */
  actions?: { tool: string; label: string }[]
  failed?: boolean
}

export const CHAT_ICON = { size: 18, strokeWidth: 1.75, 'aria-hidden': true } as const

/** Sends a conversation to an AI agent and returns its answer as a message. */
export async function askAgent(agentId: string, history: ChatMessage[], via?: 'virtual-agent'): Promise<ChatMessage> {
  try {
    const res = await api<{ reply: string; actions: ChatMessage['actions'] }>(`/agents/${agentId}/chat`, {
      body: { messages: history.filter((m) => !m.failed).slice(-40).map(({ role, content }) => ({ role, content })), ...(via && { via }) },
    })
    return { role: 'assistant', content: res.reply || '(No answer)', actions: res.actions }
  } catch (e) {
    return { role: 'assistant', content: e instanceof ApiError ? e.message : 'Something went wrong. Try again.', failed: true }
  }
}

export function MessageBubble({ message }: { message: ChatMessage }) {
  return (
    <div className={`chat-msg ${message.role}${message.failed ? ' failed' : ''}`}>
      {message.actions && message.actions.length > 0 && <p className="chat-actions">Used: {[...new Set(message.actions.map((a) => a.label))].join('; ')}</p>}
      {message.role === 'assistant' && !message.failed ? <Markdown source={message.content} /> : <p className="prewrap">{message.content}</p>}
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
