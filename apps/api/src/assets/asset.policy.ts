import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import { hasRole, type User } from '../users/user.js';

/** Assets follow the access control rules for the assets table; their classes are the admins' and asset managers'. */
@Policy()
export class AssetPolicy {
  constructor(private readonly access: AccessService) {}

  read(user: User | null) {
    return this.access.can(user, 'assets', 'read');
  }

  create(user: User | null) {
    return this.access.can(user, 'assets', 'create');
  }

  update(user: User | null) {
    return this.access.can(user, 'assets', 'write');
  }

  manageClasses(user: User | null) {
    return hasRole(user, 'admin', 'asset_manager');
  }
}
