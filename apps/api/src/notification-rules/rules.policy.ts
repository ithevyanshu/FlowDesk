import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from '../users/user.js';

@Policy()
export class RulesPolicy {
  /** A rule emails people in the workspace's name: the admins' to write. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}
