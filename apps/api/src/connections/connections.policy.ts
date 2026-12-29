import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from '../users/user.js';

@Policy()
export class ConnectionsPolicy {
  /** A key hands out setup or the whole workspace, and a pull can replace it: admins only. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}
