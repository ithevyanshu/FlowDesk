import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from '../users/user.js';

@Policy()
export class ConfigSetsPolicy {
  /** Config sets change setup across the workspace, access rules included: admins only. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}
