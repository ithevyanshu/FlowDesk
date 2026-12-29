import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import { hasRole, type User } from '../users/user.js';

/** Companies follow the access control rules for their table; with the CRM off those let nobody in. */
@Policy()
export class CompanyPolicy {
  constructor(private readonly access: AccessService) {}

  read(user: User | null) {
    return this.access.can(user, 'companies', 'read');
  }

  create(user: User | null) {
    return this.access.can(user, 'companies', 'create');
  }

  update(user: User | null) {
    return this.access.can(user, 'companies', 'write');
  }
}

@Policy()
export class ContactPolicy {
  constructor(private readonly access: AccessService) {}

  read(user: User | null) {
    return this.access.can(user, 'contacts', 'read');
  }

  create(user: User | null) {
    return this.access.can(user, 'contacts', 'create');
  }

  update(user: User | null) {
    return this.access.can(user, 'contacts', 'write');
  }

  /** It can't be undone, so it takes an admin whatever the rules say. */
  erase(user: User | null) {
    return hasRole(user, 'admin') && this.update(user);
  }
}
