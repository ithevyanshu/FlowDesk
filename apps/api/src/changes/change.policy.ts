import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import { hasRole, type User } from '../users/user.js';

/** Changes follow the access control rules for the changes table; a board member sees what they decide. */
@Policy()
export class ChangePolicy {
  constructor(private readonly access: AccessService) {}

  list(user: User | null) {
    return this.access.can(user, 'changes', 'read');
  }

  view(user: User, change: { approverIds: readonly string[] }) {
    return this.list(user) || change.approverIds.includes(user.id);
  }

  create(user: User) {
    return this.access.can(user, 'changes', 'create');
  }

  update(user: User) {
    return this.access.can(user, 'changes', 'write');
  }

  /** Boards, templates and blackout windows: how every change is run. */
  manage(user: User) {
    return hasRole(user, 'admin', 'change_manager');
  }
}
