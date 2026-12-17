import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from '../users/user.js';

@Policy()
export class FieldsPolicy {
  /** Only admins add columns and set field rules: they change every form for everyone. */
  manage(user: User | null) {
    return hasRole(user, 'admin');
  }
}
