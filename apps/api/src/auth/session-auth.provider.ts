import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { AuthenticationRegistry, SessionCookieProvider, type SessionRecord } from '@nestjs/authentication';
import { maySignIn } from '../crm/portal-access.js';
import type { Db } from '../database/db.js';
import type { User } from '../users/user.js';
import { setOrg } from '../tenancy/tenant.js';
import { UsersRepository } from '../users/users.repository.js';

/**
 * Reads the session cookie. SSO (OIDC) sign-in will create the same kind of
 * session through SignInService, so this provider stays as it is.
 */
@Injectable()
export class SessionAuth extends SessionCookieProvider<User> {
  constructor(
    private readonly usersRepository: UsersRepository,
    @InjectDrizzle() private readonly db: Db,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  async validate(session: SessionRecord) {
    const user = await this.usersRepository.findById(session.userId);
    // A customer's sign-in lasts no longer than their contact is active here.
    if (user && !(await maySignIn(this.db, user))) return null;
    // From here on, everything this request reads or writes is this workspace's.
    if (user) setOrg(user.orgId);
    return user;
  }
}
