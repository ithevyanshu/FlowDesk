import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from './user.js';

@Policy()
export class UserPolicy {
  /** Create users, change roles, deactivate accounts. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }

  /** See the user directory (to assign tickets, pick approvers). */
  list(user: User | null) {
    return hasRole(user, 'agent', 'manager', 'admin');
  }
}
