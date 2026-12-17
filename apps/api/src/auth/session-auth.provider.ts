import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, SessionCookieProvider, type SessionRecord } from '@nestjs/authentication';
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
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  async validate(session: SessionRecord) {
    const user = await this.usersRepository.findById(session.userId);
    // From here on, everything this request reads or writes is this workspace's.
    if (user) setOrg(user.orgId);
    return user;
  }
}
