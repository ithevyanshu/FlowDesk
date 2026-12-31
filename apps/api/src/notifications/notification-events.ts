import type { ServiceStatus } from '../database/schema.js';

/** The ticket events people are emailed about. Ids only: the email reads current names when it's sent. */
export type TicketEvent =
  | { type: 'created'; ticketId: string }
  /** Handed to a person, or to a group's queue (assigneeId null). Actor null: routed by the system. */
  | { type: 'assigned'; ticketId: string; actorId: string | null; groupId: string | null; assigneeId: string | null }
  /** To be worked, and no rule says by whom: the triage group picks it up. `actorId` raised or approved it. */
  | { type: 'unrouted'; ticketId: string; actorId: string }
  | { type: 'approval_needed'; ticketId: string; approverId: string }
  /** A public reply, or the comment of a reopen. */
  | { type: 'reply'; ticketId: string; actorId: string; commentId: string }
  | { type: 'status'; ticketId: string; actorId: string | null; to: 'approved' | 'resolved' | 'closed' | 'rejected'; note: string | null }
  /** Its requester called it off: whoever had it on their desk (assignee, next approver, subtasks' assignees) is told. */
  | { type: 'cancelled'; ticketId: string; actorId: string; workingIds: string[]; reason: string | null }
  /** A duplicate was merged into this ticket: its requester is told where it went. */
  | { type: 'merged'; ticketId: string; actorId: string; duplicateId: string }
  | { type: 'sla'; ticketId: string; level: 'warning' | 'breach'; clock: 'response' | 'resolution'; dueAt: string };

export type ChangeEvent =
  | { type: 'change_approval_needed'; changeId: string; approverId: string }
  | { type: 'change_assigned'; changeId: string; actorId: string | null; groupId: string | null; assigneeId: string | null }
  /** Its board approved it, or someone on it rejected it. */
  | { type: 'change_decided'; changeId: string; actorId: string; approved: boolean; note: string | null };

/** A notice changed how some services are doing: their subscribers hear of it. */
export interface StatusEvent {
  type: 'service_status';
  noticeId: string;
  updateId: string;
  actorId: string;
  changed: { serviceId: string; status: ServiceStatus }[];
  /** The same as customers see it: from notices for customers alone. None when this one isn't for them. */
  forCustomers?: { serviceId: string; status: ServiceStatus }[];
}

/** Follow-ups on customers that are due, all to the one person who has them. */
export interface FollowUpEvent {
  type: 'follow_ups_due';
  ownerId: string;
  activityIds: string[];
}

/**
 * Something in HR. What it says comes from the HR module when it's sent (HrMailSource): the
 * records are closed to this one, and the outbox keeps ids only.
 */
export interface HrEvent {
  type: 'hr';
  kind: string;
  /** The record it's about. */
  hrId: string;
  userIds: string[];
}

/** What a notification rule told someone, by email: the text is the notification's. */
export interface RuleEvent {
  type: 'rule';
  notificationId: string;
  userId: string;
}

/** A report due by email. It's run for each person as it's sent. */
export interface ReportEvent {
  type: 'report';
  reportId: string;
  userIds: string[];
}

export type NotificationEvent = TicketEvent | ChangeEvent | StatusEvent | FollowUpEvent | HrEvent | RuleEvent | ReportEvent;

/** The record an event is about: its emails go out in order. */
export const subjectOf = (event: NotificationEvent) => ('ticketId' in event ? event.ticketId : 'changeId' in event ? event.changeId : 'noticeId' in event ? event.noticeId : 'hrId' in event ? event.hrId : 'notificationId' in event ? event.notificationId : 'reportId' in event ? event.reportId : event.ownerId);

export const NOTIFICATION_TOPIC = 'ticket.notification';
