import { Policy } from '@nestjs/authorization';
import type { TicketStatus } from '../database/schema.js';
import { isStaff, type User } from '../users/user.js';
import { EDITABLE } from './workflow.js';

/** What a policy needs to know about a ticket. */
export interface TicketAccess {
  requesterId: string;
  createdById: string;
  status: TicketStatus;
  /** Everyone in the ticket's approval chain, at any step. */
  approverIds?: readonly string[];
}

/** Closed and rejected tickets are the record: nothing more is added. */
const LOCKED: TicketStatus[] = ['closed', 'rejected'];

@Policy()
export class TicketPolicy {
  /** Agents, managers and admins see every ticket. */
  viewAll(user: User) {
    return isStaff(user);
  }

  /** Requesters see tickets raised by or for them, approvers the requests in their chain; staff see all. */
  view(user: User, ticket: TicketAccess) {
    return (
      isStaff(user) ||
      ticket.requesterId === user.id ||
      ticket.createdById === user.id ||
      !!ticket.approverIds?.includes(user.id)
    );
  }

  /** Only the approver whose step is next decides, and only while the request waits. */
  decideApproval(user: User, ticket: TicketAccess, approval: { approverId: string }) {
    return ticket.status === 'pending_approval' && approval.approverId === user.id;
  }

  /** Staff change priority, category and assignment while the ticket is open. */
  update(user: User, ticket: TicketAccess) {
    return isStaff(user) && EDITABLE.includes(ticket.status);
  }

  /** Anyone who can see a ticket may reply on it until it is closed or rejected. */
  comment(user: User, ticket: TicketAccess) {
    return this.view(user, ticket) && !LOCKED.includes(ticket.status);
  }

  /** Work notes are the desk's own: staff write them, on tickets still open. */
  addWorkNote(user: User, ticket: TicketAccess) {
    return isStaff(user) && !LOCKED.includes(ticket.status);
  }

  /** Requesters never see work notes or the files attached to them. */
  readWorkNotes(user: User) {
    return isStaff(user);
  }

  /** The service desk logs tickets for someone else, e.g. from a phone call. */
  createOnBehalf(user: User) {
    return isStaff(user);
  }
}
