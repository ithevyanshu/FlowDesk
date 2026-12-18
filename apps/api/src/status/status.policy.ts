import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { User } from '../users/user.js';

/** Services and their notices follow the access control rules for the services and status_notices tables. */
@Policy()
export class StatusPolicy {
  constructor(private readonly access: AccessService) {}

  read(user: User | null) {
    return this.access.can(user, 'services', 'read') && this.access.can(user, 'status_notices', 'read');
  }

  createService(user: User | null) {
    return this.access.can(user, 'services', 'create');
  }

  updateService(user: User | null) {
    return this.access.can(user, 'services', 'write');
  }

  post(user: User | null) {
    return this.access.can(user, 'status_notices', 'create');
  }

  update(user: User | null) {
    return this.access.can(user, 'status_notices', 'write');
  }
}
