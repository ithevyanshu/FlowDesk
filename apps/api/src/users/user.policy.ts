import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { User } from './user.js';

@Policy()
export class UserPolicy {
  constructor(private readonly access: AccessService) {}

  /** Create users, change roles, deactivate accounts, reset passwords. */
  manage(user: User | null) {
    return this.access.can(user, 'users', 'write');
  }

  /** Add people, one at a time or from a file. */
  create(user: User | null) {
    return this.access.can(user, 'users', 'create');
  }

  /** Give and take roles: the roles field of users. */
  setRoles(user: User | null) {
    return this.access.canField(user, 'users', 'write', 'roles');
  }

  /** See the user directory (to assign tickets, pick approvers). */
  list(user: User | null) {
    return this.access.can(user, 'users', 'read');
  }
}
