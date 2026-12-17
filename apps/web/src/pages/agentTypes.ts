export type AiProvider = 'anthropic' | 'openai' | 'google'

export interface Agent {
  id: string
  name: string
  provider: AiProvider
  model: string
  apiKeyHint: string
  instructions: string
  tools: string[]
  chat: 'off' | 'everyone' | 'staff'
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface AgentOptions {
  providers: { id: AiProvider; models: string[] }[]
  tools: { id: string; write: boolean; label: string }[]
  keysStorable: boolean
}

export const PROVIDER_LABEL: Record<AiProvider, string> = {
  anthropic: 'Claude (Anthropic)',
  openai: 'ChatGPT (OpenAI)',
  google: 'Gemini (Google)',
}

export const CHAT_LABEL: Record<Agent['chat'], string> = {
  everyone: 'Chat for everyone',
  staff: 'Chat for staff',
  off: 'No chat',
}
