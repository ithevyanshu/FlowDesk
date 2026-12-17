import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { User } from '../users/user.js';

@Policy()
export class ReportsPolicy {
  constructor(private readonly access: AccessService) {}

  /** Reports count every ticket, so by default only the desk sees them. */
  view(user: User | null) {
    return this.access.can(user, 'reports', 'read');
  }
}
