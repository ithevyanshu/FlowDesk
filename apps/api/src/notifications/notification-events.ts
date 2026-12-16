/** The ticket events people are emailed about. Ids only: the email reads current names when it's sent. */
export type NotificationEvent =
  | { type: 'created'; ticketId: string }
  /** Handed to a person, or to a group's queue (assigneeId null). Actor null: routed by the system. */
  | { type: 'assigned'; ticketId: string; actorId: string | null; groupId: string | null; assigneeId: string | null }
  | { type: 'approval_needed'; ticketId: string; approverId: string }
  /** A public reply, or the comment of a reopen. */
  | { type: 'reply'; ticketId: string; actorId: string; commentId: string }
  | { type: 'status'; ticketId: string; actorId: string | null; to: 'approved' | 'resolved' | 'closed' | 'rejected'; note: string | null }
  | { type: 'sla'; ticketId: string; level: 'warning' | 'breach'; clock: 'response' | 'resolution'; dueAt: string };

export const NOTIFICATION_TOPIC = 'ticket.notification';
