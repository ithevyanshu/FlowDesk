import { ConflictException, Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, gt, isNull, or } from 'drizzle-orm';
import { maySignIn } from '../crm/portal-access.js';
import type { Db } from '../database/db.js';
import { apiTokens, auditLog } from '../database/schema.js';
import { orgId } from '../tenancy/tenant.js';
import type { Role, User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';

@Injectable()
export class CredentialsService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
    @InjectDrizzle() private readonly db: Db,
  ) {}

  /** `temporary`: an admin chose the password, so the user is asked to replace it. */
  async register(input: { email: string; name: string; password: string; roles?: Role[]; temporary?: boolean }): Promise<User> {
    if (await this.usersRepository.findByEmail(input.email)) {
      throw new ConflictException('That address has a FlowDesk account already, here or in another company. Each account needs an address of its own.');
    }
    return this.usersRepository.create({
      email: input.email,
      name: input.name,
      roles: input.roles,
      passwordHash: await this.passwordHasher.hash(input.password),
      passwordChangeRequired: input.temporary ?? false,
    });
  }

  /** The user, or `null` when the email or the password is wrong. */
  async verify(email: string, password: string): Promise<User | null> {
    const found = await this.usersRepository.findCredentials(email);
    // With no account, verify() checks a dummy hash so timing does not reveal registered emails.
    const valid = await this.passwordHasher.verify(password, found?.passwordHash);
    if (!valid || !found?.passwordHash) {
      return null;
    }
    if (!(await maySignIn(this.db, found.user))) return null;
    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.usersRepository.updatePasswordHash(found.user.id, await this.passwordHasher.hash(password));
    }
    return found.user;
  }

  /** `temporary`: set by an admin, to be replaced; otherwise chosen by the user. */
  async setPassword(actorId: string, userId: string, password: string, { temporary }: { temporary: boolean }) {
    await this.usersRepository.updatePasswordHash(userId, await this.passwordHasher.hash(password), temporary);
    // Whoever knew the old password could have made themselves a token with it.
    await this.revokeTokens(userId, orgId(), actorId);
    if (actorId !== userId) await this.db.insert(auditLog).values({ orgId: orgId(), entityType: 'user', entityId: userId, actorId, action: 'password_reset', changes: {} });
  }

  /** Access tokens that still work, without anything that opens them. */
  tokensOf(userId: string) {
    return this.db
      .select({ id: apiTokens.id, name: apiTokens.name, access: apiTokens.access, createdAt: apiTokens.createdAt, lastUsedAt: apiTokens.lastUsedAt, expiresAt: apiTokens.expiresAt })
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt), or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, new Date()))))
      .orderBy(desc(apiTokens.createdAt));
  }

  /** The access tokens a person made for their assistants stop working: every one, or `only` that one. How many did. */
  async revokeTokens(userId: string, org: string, actorId: string | null, only?: string) {
    const gone = await this.db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt), only ? eq(apiTokens.id, only) : undefined))
      .returning({ name: apiTokens.name });
    if (gone.length) await this.db.insert(auditLog).values(gone.map((t) => ({ orgId: org, entityType: 'user' as const, entityId: userId, actorId, action: 'token_revoked', changes: { token: { from: t.name, to: null } } })));
    return gone.length;
  }
}
