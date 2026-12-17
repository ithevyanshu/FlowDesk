import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from '../users/user.js';

@Policy()
export class AccessPolicy {
  /** Only admins set who reaches what. Fixed to the role, so no rule can lock admins out. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}
