import type { TicketStatus } from '../database/schema.js';

/** Ticket statuses as people read them, for search results. */
export const STATUS_LABEL: Record<TicketStatus, string> = {
  new: 'New',
  pending_approval: 'Pending approval',
  assigned: 'Assigned',
  in_progress: 'In progress',
  on_hold: 'On hold',
  resolved: 'Resolved',
  closed: 'Closed',
  rejected: 'Rejected',
};
