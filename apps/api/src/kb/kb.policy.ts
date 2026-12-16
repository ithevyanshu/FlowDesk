import { Policy } from '@nestjs/authorization';
import { isStaff, type User } from '../users/user.js';

export interface ArticleAccess {
  status: 'draft' | 'published' | 'archived';
}

@Policy()
export class KbPolicy {
  /** Everyone reads published articles; the desk also sees drafts and archived ones. */
  read(user: User | null, article: ArticleAccess) {
    return article.status === 'published' || isStaff(user);
  }

  /** Agents, managers and admins write, publish and archive articles. */
  write(user: User | null) {
    return isStaff(user);
  }
}
