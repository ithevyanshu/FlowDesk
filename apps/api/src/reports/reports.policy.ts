import { Policy } from '@nestjs/authorization';
import { isStaff, type User } from '../users/user.js';

@Policy()
export class ReportsPolicy {
  /** Reports count every ticket, so only the desk (agents, managers, admins) sees them. */
  view(user: User | null) {
    return isStaff(user);
  }
}
