import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { User } from '../users/user.js';

@Policy()
export class RoutingPolicy {
  constructor(private readonly access: AccessService) {}

  /** See groups and their members, to assign tickets. */
  view(user: User | null) {
    return this.access.can(user, 'groups', 'read');
  }

  /** Create and rename groups and change who is in them. */
  manage(user: User | null) {
    return this.access.can(user, 'groups', 'write');
  }

  /** Add categories and set which group each goes to. */
  manageCategories(user: User | null) {
    return this.access.can(user, 'categories', 'write');
  }
}
