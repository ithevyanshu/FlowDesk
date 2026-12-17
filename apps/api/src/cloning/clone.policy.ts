import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from '../users/user.js';

@Policy()
export class ClonePolicy {
  /** A clone holds the whole workspace, people and tickets included: admins only. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}
