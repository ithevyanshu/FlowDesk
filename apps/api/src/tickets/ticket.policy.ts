import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { AccessTable, TicketStatus, TicketType } from '../database/schema.js';
import { isStaff, type User } from '../users/user.js';
import { EDITABLE } from './workflow.js';

/** What a policy needs to know about a ticket. */
export interface TicketAccess {
  type: TicketType;
  requesterId: string;
  createdById: string;
  status: TicketStatus;
  /** Everyone in the ticket's approval chain, at any step. */
  approverIds?: readonly string[];
}

/** Closed and rejected tickets are the record: nothing more is added. */
const LOCKED: TicketStatus[] = ['closed', 'rejected'];

/** Incidents and requests are separate tables for access: an admin can open one and not the other. */
export const tableFor = (type: TicketType): AccessTable => (type === 'incident' ? 'incidents' : 'requests');

@Policy()
export class TicketPolicy {
  constructor(private readonly access: AccessService) {}

  /** Raise a ticket of this type: write on its table. */
  create(user: User, type: TicketType) {
    return this.access.can(user, tableFor(type), 'write');
  }

  /** Agents, managers and admins see every ticket (of the types they can read). */
  viewAll(user: User) {
    return isStaff(user);
  }

  /** Requesters see tickets raised by or for them, approvers the requests in their chain; staff see all. */
  view(user: User, ticket: TicketAccess) {
    return (
      this.access.can(user, tableFor(ticket.type), 'read') &&
      (isStaff(user) ||
      ticket.requesterId === user.id ||
      ticket.createdById === user.id ||
      !!ticket.approverIds?.includes(user.id))
    );
  }

  /** Only the approver whose step is next decides, and only while the request waits. */
  decideApproval(user: User, ticket: TicketAccess, approval: { approverId: string }) {
    return ticket.status === 'pending_approval' && approval.approverId === user.id;
  }

  /** Staff change priority, category and assignment while the ticket is open. */
  update(user: User, ticket: TicketAccess) {
    return isStaff(user) && this.access.can(user, tableFor(ticket.type), 'write') && EDITABLE.includes(ticket.status);
  }

  /** Anyone who can see a ticket may reply on it until it is closed or rejected. */
  comment(user: User, ticket: TicketAccess) {
    return this.view(user, ticket) && this.access.can(user, tableFor(ticket.type), 'write') && !LOCKED.includes(ticket.status);
  }

  /** Work notes are the desk's own: staff write them, on tickets still open. */
  addWorkNote(user: User, ticket: TicketAccess) {
    return isStaff(user) && this.access.can(user, tableFor(ticket.type), 'write') && !LOCKED.includes(ticket.status);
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
