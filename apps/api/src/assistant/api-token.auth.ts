import { Injectable, type ExecutionContext } from '@nestjs/common';
import { ApiKeyProvider, AuthenticationRegistry, MfaService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull } from 'drizzle-orm';
import type { Request } from 'express';
import { AccessService } from '../access/access.service.js';
import type { Db } from '../database/db.js';
import { apiTokens } from '../database/schema.js';
import { setOrg } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';

export const MCP_PATH = '/api/mcp';

export interface TokenInfo {
  id: string;
  access: 'read' | 'write';
}

/** The token a request signed in with, by its user object (one per request). */
const tokens = new WeakMap<User, TokenInfo>();
export const tokenOf = (user: User) => tokens.get(user);

/**
 * Personal access tokens, `fd_<id>_<secret>` in `Authorization: Bearer`. They open the MCP
 * server and nothing else: the rest of the API signs in with the session cookie only.
 */
@Injectable()
export class ApiTokenAuth extends ApiKeyProvider<User> {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly users: UsersRepository,
    private readonly access: AccessService,
    private readonly mfa: MfaService,
    registry: AuthenticationRegistry,
  ) {
    super({ prefix: 'fd', realm: 'flowdesk' });
    registry.registerProvider(this, { order: 2 });
  }

  override async authenticate(context: ExecutionContext) {
    if (context.getType() === 'http') {
      const request = context.switchToHttp().getRequest<Request>();
      if (!request.originalUrl.startsWith(MCP_PATH)) return null;
    }
    return super.authenticate(context);
  }

  protected async findKey(id: string) {
    const [row] = await this.db
      .select()
      .from(apiTokens)
      .where(and(eq(apiTokens.id, id), isNull(apiTokens.revokedAt)));
    if (!row) return null;
    // From here on, the request is in the token's workspace (the hash is checked next).
    setOrg(row.orgId);
    const user = await this.users.findById(row.userId);
    if (!user) return null;
    // Neither works until they can sign in themselves: a temporary password chosen by someone else, or a second step still to set up.
    if (user.passwordChangeRequired || (this.access.asksTwoStep(user) && !(await this.mfa.isEnrolled(user.id)))) return null;
    tokens.set(user, { id: row.id, access: row.access });
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
      await this.db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, id));
    }
    return { hash: row.hash, user, expiresAt: row.expiresAt };
  }
}
