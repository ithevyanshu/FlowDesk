import { Policy } from '@nestjs/authorization';
import { isStaff, type User } from '../users/user.js';

/** What a policy needs to know about a ticket. */
export interface TicketAccess {
  requesterId: string;
  createdById: string;
}

@Policy()
export class TicketPolicy {
  /** Agents, managers and admins see every ticket. */
  viewAll(user: User) {
    return isStaff(user);
  }

  /** Requesters see tickets raised by or for them; staff see all. Approvers gain access in ITSM-9. */
  view(user: User, ticket: TicketAccess) {
    return isStaff(user) || ticket.requesterId === user.id || ticket.createdById === user.id;
  }

  /** The service desk logs tickets for someone else, e.g. from a phone call. */
  createOnBehalf(user: User) {
    return isStaff(user);
  }
}
