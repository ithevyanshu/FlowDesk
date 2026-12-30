/** The workspace's support mailbox, as /inbound-mail answers. */
export interface SupportMailbox {
  passwordStorable: boolean
  serverOn: boolean
  mailbox: {
    enabled: boolean
    address: string
    host: string
    port: number
    security: 'tls' | 'starttls' | 'none'
    username: string
    folder: string
    unknownSenders: 'ignore' | 'create'
    senderCheck: 'verified' | 'none'
    authServer: string | null
    lastPollAt: string | null
    lastOkAt: string | null
    lastError: string | null
  } | null
  emails: {
    id: string
    from: string
    subject: string
    outcome: 'processing' | 'ticket' | 'comment' | 'ignored' | 'failed' | 'held'
    note: string | null
    receivedAt: string
    ticket: { id: string; number: string; type: string } | null
  }[]
}

export const OUTCOME_LABEL: Record<SupportMailbox['emails'][number]['outcome'], string> = {
  processing: 'Being read',
  ticket: 'New ticket',
  comment: 'Reply',
  ignored: 'Ignored',
  failed: 'Failed',
  held: 'Held',
}

/** One line on the connection. */
export function mailboxState({ serverOn, mailbox }: SupportMailbox) {
  if (!mailbox) return 'Not set up'
  if (!serverOn) return 'Switched off for this whole server'
  if (!mailbox.enabled) return 'Switched off'
  if (mailbox.lastError) return 'Not working'
  return mailbox.lastOkAt ? 'Connected' : 'Waiting for the first check'
}
