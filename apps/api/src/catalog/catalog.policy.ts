import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from '../users/user.js';

@Policy()
export class CatalogPolicy {
  /** Admins edit the catalog: items, their forms and their approval chains. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}
