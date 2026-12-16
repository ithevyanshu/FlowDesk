// Ticket status rules (docs/requirements.md, "Status workflows"). Pure functions: no I/O.
import type { TicketStatus } from '../database/schema.js';
import { isStaff, type User } from '../users/user.js';

/** What the person making the change must write. */
export type NoteKind = 'reason' | 'resolution' | 'comment';

export interface TransitionRule {
  from: TicketStatus;
  to: TicketStatus;
  /** Who may make the change. */
  who: 'staff' | 'requester';
  requires?: NoteKind;
}

/**
 * Changes made through POST /tickets/:ref/transitions.
 * New -> Assigned happens by assigning a group or person (PATCH), and
 * Pending approval -> Assigned / Rejected by the approver (ITSM-9).
 */
export const TRANSITIONS: readonly TransitionRule[] = [
  { from: 'assigned', to: 'in_progress', who: 'staff' },
  { from: 'in_progress', to: 'on_hold', who: 'staff', requires: 'reason' },
  { from: 'on_hold', to: 'in_progress', who: 'staff' },
  { from: 'in_progress', to: 'resolved', who: 'staff', requires: 'resolution' },
  { from: 'resolved', to: 'closed', who: 'requester' },
  { from: 'resolved', to: 'in_progress', who: 'requester', requires: 'comment' },
];

/** Statuses where staff may still edit priority, category and assignment. */
export const EDITABLE: readonly TicketStatus[] = ['new', 'assigned', 'in_progress', 'on_hold'];

export interface WorkflowTicket {
  status: TicketStatus;
  requesterId: string;
}

const allowedFor = (user: User, ticket: WorkflowTicket, rule: TransitionRule) =>
  rule.who === 'staff' ? isStaff(user) : ticket.requesterId === user.id;

/** The changes this user may make to this ticket now, for the UI's buttons. */
export function availableTransitions(user: User, ticket: WorkflowTicket) {
  return TRANSITIONS.filter((rule) => rule.from === ticket.status && allowedFor(user, ticket, rule)).map(
    ({ to, requires }) => ({ to, requires }),
  );
}

export type TransitionCheck =
  | { ok: true; rule: TransitionRule }
  | { ok: false; reason: 'invalid' | 'forbidden' | 'note_required' };

export function checkTransition(user: User, ticket: WorkflowTicket, to: TicketStatus, note?: string): TransitionCheck {
  const rule = TRANSITIONS.find((r) => r.from === ticket.status && r.to === to);
  if (!rule) return { ok: false, reason: 'invalid' };
  if (!allowedFor(user, ticket, rule)) return { ok: false, reason: 'forbidden' };
  if (rule.requires && !note?.trim()) return { ok: false, reason: 'note_required' };
  return { ok: true, rule };
}
