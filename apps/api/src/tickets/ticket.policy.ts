import { Policy } from '@nestjs/authorization';
import { AccessService, tableFor, type TicketFacts } from '../access/access.service.js';
import type { TicketStatus, TicketType } from '../database/schema.js';
import { hasRole, isCustomer, isStaff, type User } from '../users/user.js';
import { EDITABLE } from './workflow.js';

export { tableFor };

/** What a policy needs to know about a ticket. */
export interface TicketAccess extends TicketFacts {
  status: TicketStatus;
}

/** The fields PATCH /tickets/:ref changes, by the names access rules use. */
export const TICKET_FIELDS = ['priority', 'category', 'group', 'assignee', 'company', 'contact'] as const;
export type TicketField = (typeof TICKET_FIELDS)[number];

/** Closed and rejected tickets are the record: nothing more is added. */
const LOCKED: TicketStatus[] = ['closed', 'rejected'];

/** Every check goes through the access control rules for the ticket's type. */
@Policy()
export class TicketPolicy {
  constructor(private readonly access: AccessService) {}

  /** Raise a ticket of this type. */
  create(user: User, type: TicketType) {
    return this.access.can(user, tableFor(type), 'create');
  }

  /** Raise it for someone else, e.g. from a phone call. */
  createOnBehalf(user: User, type: TicketType) {
    return this.access.can(user, tableFor(type), 'create') && this.access.canField(user, tableFor(type), 'create', 'requester');
  }

  view(user: User, ticket: TicketAccess) {
    return this.access.canTicket(user, 'read', ticket);
  }

  /**
   * Only the approver whose step is next decides, and only while the request waits. Nobody decides one
   * they raised: a step that landed on them (before that was a rule, or by a change of approver) is an admin's.
   */
  decideApproval(user: User, ticket: TicketAccess, approval: { approverId: string }) {
    const own = (id: string) => id === ticket.requesterId || id === ticket.createdById;
    if (ticket.status !== 'pending_approval' || own(user.id)) return false;
    return approval.approverId === user.id || (own(approval.approverId) && hasRole(user, 'admin'));
  }

  /** Change a field while the ticket is open. */
  async updateField(user: User, ticket: TicketAccess, field: TicketField) {
    // The customer is the desk's business: it takes seeing companies, or contacts, as well.
    if (field === 'company' || field === 'contact') {
      if (!isStaff(user) || !this.access.can(user, field === 'company' ? 'companies' : 'contacts', 'read')) return false;
    }
    return (
      EDITABLE.includes(ticket.status) &&
      (await this.access.canTicket(user, 'write', ticket)) &&
      this.access.canField(user, tableFor(ticket.type), 'write', field, ticket)
    );
  }

  /** Change any field at all: whether to show the ticket's edit controls. */
  async update(user: User, ticket: TicketAccess) {
    for (const field of TICKET_FIELDS) if (await this.updateField(user, ticket, field)) return true;
    return this.updateCustom(user, ticket);
  }

  /** Fill in the columns admins added, while the ticket is open. */
  async updateCustom(user: User, ticket: TicketAccess) {
    return !isCustomer(user) && EDITABLE.includes(ticket.status) && (await this.access.canTicket(user, 'write', ticket));
  }

  /** Move the ticket along its workflow (the workflow then says who makes which move). */
  async transition(user: User, ticket: TicketAccess) {
    return this.access.canTicket(user, 'write', ticket);
  }

  /** Call off a ticket they raised, before it's resolved: from then on they close or reopen it. */
  async cancel(user: User, ticket: TicketAccess) {
    return ticket.requesterId === user.id && (ticket.status === 'pending_approval' || EDITABLE.includes(ticket.status)) && (await this.access.canTicket(user, 'write', ticket));
  }

  /** Reply on a ticket until it is closed or rejected. */
  async comment(user: User, ticket: TicketAccess) {
    if (LOCKED.includes(ticket.status) || !(await this.access.canTicket(user, 'read', ticket))) return false;
    return !!ticket.affectedIds?.includes(user.id) || this.access.canTicket(user, 'write', ticket);
  }

  /** Work notes are the desk's own by default; a work_notes field rule says who. */
  async addWorkNote(user: User, ticket: TicketAccess) {
    return (
      !LOCKED.includes(ticket.status) &&
      (await this.access.canTicket(user, 'write', ticket)) &&
      this.access.canField(user, tableFor(ticket.type), 'write', 'work_notes', ticket)
    );
  }

  readWorkNotes(user: User, ticket: TicketAccess) {
    return this.access.canField(user, tableFor(ticket.type), 'read', 'work_notes', ticket);
  }
}
