import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { User } from '../users/user.js';

@Policy()
export class CatalogPolicy {
  constructor(private readonly access: AccessService) {}

  /** Add catalog items. */
  create(user: User | null) {
    return this.access.can(user, 'catalog', 'create');
  }

  /** Edit the catalog: items, their forms and their approval chains. */
  manage(user: User | null) {
    return this.access.can(user, 'catalog', 'write');
  }
}
