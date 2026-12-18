import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from '../users/user.js';

@Policy()
export class SystemLogsPolicy {
  /** Admins read their workspace's entries; the server-wide ones need SYSTEM_LOG_ADMINS too. */
  read(user: User | null) {
    return hasRole(user, 'admin');
  }
}
