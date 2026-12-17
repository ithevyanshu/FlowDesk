import { Policy } from '@nestjs/authorization';
import { hasRole, type User } from '../users/user.js';

@Policy()
export class ListsPolicy {
  /** Only people with the List editor role choose the columns everyone sees. */
  configure(user: User | null) {
    return hasRole(user, 'list_editor');
  }
}
