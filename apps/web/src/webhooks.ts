// Webhooks: other systems told when records change (apps/api/src/webhooks).
import type { RuleTable } from './notificationRules'

export type WebhookEvent = 'created' | 'updated'
export interface Webhook {
  id: string
  name: string
  url: string
  tables: RuleTable[]
  events: WebhookEvent[]
  active: boolean
  failures: number
  failingSince: string | null
  retryAt: string | null
  lastSentAt: string | null
  lastError: string | null
}
export interface WebhookDetail extends Webhook {
  waiting: number
  deliveries: { id: number; table: RuleTable; event: WebhookEvent; state: 'waiting' | 'sent' | 'failed'; attempts: number; error: string | null; createdAt: string }[]
}
