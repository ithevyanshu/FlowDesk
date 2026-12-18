/** A conversation with an AI agent, as the Agent sessions list shows it. */
export interface AgentSessionSummary {
  id: string
  userId: string | null
  userName: string
  agentId: string | null
  agentName: string
  surface: 'desk' | 'portal'
  page: string
  tickets: string[]
  toolCalls: number
  messageCount: number
  startedAt: string
  lastActivityAt: string
  endedAt: string | null
}

export interface AgentSessionToolCall {
  tool: string
  label: string
  input: unknown
  ok: boolean
  error?: string
}

export interface AgentSessionMessage {
  role: 'user' | 'assistant'
  content: string
  at: string
  tools?: AgentSessionToolCall[]
  failed?: boolean
}

export interface AgentSession extends Omit<AgentSessionSummary, 'messageCount'> {
  messages: AgentSessionMessage[]
}

export const SURFACE_LABEL = { desk: 'Agent Panel', portal: 'AgentDesk' } as const
