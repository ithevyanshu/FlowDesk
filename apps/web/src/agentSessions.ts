import { useEffect, useRef } from 'react'
import type { AgentSessionRef } from './ChatThread'

/** Ends a recorded session (a new conversation, or leaving the page); the next message starts another. */
export function endAgentSession(session: AgentSessionRef) {
  const id = session.current
  session.current = undefined
  if (!id) return
  // keepalive: it still goes when the page is being closed.
  void fetch(`/api/agent-sessions/${id}/end`, { method: 'POST', keepalive: true, credentials: 'same-origin' }).catch(() => {})
}

/** Ends the sessions when the page is closed or left. */
export function useEndSessionsOnLeave(sessions: () => AgentSessionRef[]) {
  const latest = useRef(sessions)
  useEffect(() => {
    latest.current = sessions
  })
  useEffect(() => {
    const onHide = () => latest.current().forEach(endAgentSession)
    window.addEventListener('pagehide', onHide)
    return () => window.removeEventListener('pagehide', onHide)
  }, [])
}
