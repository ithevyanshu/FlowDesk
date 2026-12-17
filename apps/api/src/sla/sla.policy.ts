import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { User } from '../users/user.js';

/** SLA definitions and every ticket's SLA clocks: the 'slas' table of the access rules. */
@Policy()
export class SlaPolicy {
  constructor(private readonly access: AccessService) {}

  view(user: User | null) {
    return this.access.can(user, 'slas', 'read');
  }

  create(user: User | null) {
    return this.access.can(user, 'slas', 'create');
  }

  manage(user: User | null) {
    return this.access.can(user, 'slas', 'write');
  }
}
