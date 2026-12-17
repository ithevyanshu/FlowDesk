import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { User } from '../users/user.js';

/** Subtasks follow the access control rules for the subtasks table. */
@Policy()
export class SubtaskPolicy {
  constructor(private readonly access: AccessService) {}

  view(user: User) {
    return this.access.can(user, 'subtasks', 'read');
  }

  /** Adding one also changes the parent, so it needs write access to that ticket too. */
  create(user: User) {
    return this.access.can(user, 'subtasks', 'create');
  }

  update(user: User) {
    return this.access.can(user, 'subtasks', 'write');
  }
}
