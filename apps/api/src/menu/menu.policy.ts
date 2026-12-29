import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from '../users/user.js';

@Policy()
export class MenuPolicy {
  /** What's in everyone's menu is the admins' to decide. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}
