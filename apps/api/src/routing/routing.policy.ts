import { Policy } from '@nestjs/authorization';
import { hasRole, isStaff, type User } from '../users/user.js';

@Policy()
export class RoutingPolicy {
  /** Staff see groups and their members, to assign tickets. */
  view(user: User | null) {
    return isStaff(user);
  }

  /** Admins create groups, change members and set category routing. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}
