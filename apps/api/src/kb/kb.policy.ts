import { Policy } from '@nestjs/authorization';
import { AccessService } from '../access/access.service.js';
import type { User } from '../users/user.js';

export interface ArticleAccess {
  status: 'draft' | 'published' | 'archived';
}

@Policy()
export class KbPolicy {
  constructor(private readonly access: AccessService) {}

  /** Readers see published articles; writers also see drafts and archived ones. */
  read(user: User | null, article: ArticleAccess) {
    return article.status === 'published' ? this.access.can(user, 'knowledge', 'read') : this.write(user);
  }

  /** Start a new article. */
  create(user: User | null) {
    return this.access.can(user, 'knowledge', 'create');
  }

  /** Write, publish and archive articles. */
  write(user: User | null) {
    return this.access.can(user, 'knowledge', 'write');
  }
}
