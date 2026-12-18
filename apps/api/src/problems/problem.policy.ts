import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { User } from '../users/user.js';

/** Problems follow the access control rules for the problems table. */
@Policy()
export class ProblemPolicy {
  constructor(private readonly access: AccessService) {}

  view(user: User) {
    return this.access.can(user, 'problems', 'read');
  }

  create(user: User) {
    return this.access.can(user, 'problems', 'create');
  }

  /** Linking an incident also changes that incident, so it needs write access to it too. */
  update(user: User) {
    return this.access.can(user, 'problems', 'write');
  }
}
