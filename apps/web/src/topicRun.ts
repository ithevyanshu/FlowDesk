import { useRef, useState } from 'react'
import { api, ApiError } from './api'
import type { ChatMessage } from './ChatThread'
import type { TopicSummary } from './pages/topicTypes'

interface Turn {
  messages: { text: string; links?: { kind: 'ticket' | 'article'; ref: string; label: string }[]; failed?: boolean }[]
  ask?: { question: string; choices: string[] }
  /** Handed back unchanged with the answer; the server signs it. */
  state?: { at: string; vars: Record<string, string>; sig: string }
  done: boolean
}

/** Turns a topic's answer into chat messages, with its links where this shell keeps them. */
function toMessages(turn: Turn, paths: { ticket: (n: string) => string; article: (s: string) => string }): ChatMessage[] {
  const out: ChatMessage[] = turn.messages.map((m) => ({
    role: 'assistant',
    content: m.text,
    failed: m.failed,
    links: m.links?.map((l) => ({ to: l.kind === 'ticket' ? paths.ticket(l.ref) : paths.article(l.ref), label: l.label })),
  }))
  if (turn.ask) out.push({ role: 'assistant', content: turn.ask.question, choices: turn.ask.choices })
  return out
}

/**
 * A topic running in a chat: start one, answer its questions, or leave it. The flow runs on the
 * server as the person chatting; this keeps where it stopped and what it knows between turns.
 */
export function useTopicRun(where: 'portal' | 'desk', paths: { ticket: (n: string) => string; article: (s: string) => string }) {
  type Run = { topic: TopicSummary; state?: Turn['state']; waiting: boolean } | null
  const [active, setRun] = useState<Run>(null)
  // The latest run, for answers sent before React re-renders.
  const current = useRef<Run>(null)
  const setActive = (run: Run) => {
    current.current = run
    setRun(run)
  }

  async function call(topic: TopicSummary, body: object): Promise<ChatMessage[]> {
    try {
      const turn = await api<Turn>(`/topics/${topic.id}/run`, { body: { where, ...body } })
      setActive(turn.done ? null : { topic, state: turn.state, waiting: !!turn.ask })
      return toMessages(turn, paths)
    } catch (e) {
      setActive(null)
      return [{ role: 'assistant', content: e instanceof ApiError ? e.message : 'That topic couldn’t run. Try again.', failed: true }]
    }
  }

  return {
    active,
    start: (topic: TopicSummary) => call(topic, {}),
    /** Sends an answer to the question the running topic asked. */
    answer: (text: string) => {
      const run = current.current
      if (!run?.state) return Promise.resolve<ChatMessage[]>([])
      return call(run.topic, { state: run.state, answer: text })
    },
    stop: () => setActive(null),
  }
}
