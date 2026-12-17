import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { apiTokens, auditLog } from '../database/schema.js';
import { orgId } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';
import { ApiTokenAuth } from './api-token.auth.js';
import type { CreateTokenDto } from './assistant.schemas.js';

const DAY = 86_400_000;

@Injectable()
export class TokensService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly auth: ApiTokenAuth,
  ) {}

  list(user: User) {
    return this.db
      .select({
        id: apiTokens.id,
        name: apiTokens.name,
        access: apiTokens.access,
        createdAt: apiTokens.createdAt,
        lastUsedAt: apiTokens.lastUsedAt,
        expiresAt: apiTokens.expiresAt,
      })
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, user.id), isNull(apiTokens.revokedAt)))
      .orderBy(desc(apiTokens.createdAt));
  }

  /** The whole token is in this answer only; the database keeps its hash. */
  async create(user: User, { name, access, expiresInDays }: CreateTokenDto) {
    const { key, id, hash } = this.auth.generate();
    const expiresAt = expiresInDays ? new Date(Date.now() + expiresInDays * DAY) : null;
    await this.db.transaction(async (tx) => {
      await tx.insert(apiTokens).values({ id, orgId: orgId(), userId: user.id, name, hash, access, expiresAt });
      await tx.insert(auditLog).values({
        orgId: orgId(),
        entityType: 'user',
        entityId: user.id,
        actorId: user.id,
        action: 'token_created',
        changes: { token: { from: null, to: `${name} (${access})` } },
      });
    });
    return { id, name, access, expiresAt, token: key };
  }

  async revoke(user: User, id: string) {
    const [row] = await this.db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, user.id), isNull(apiTokens.revokedAt)))
      .returning({ name: apiTokens.name });
    if (!row) throw new NotFoundException('Token not found');
    await this.db.insert(auditLog).values({
      orgId: orgId(),
      entityType: 'user',
      entityId: user.id,
      actorId: user.id,
      action: 'token_revoked',
      changes: { token: { from: row.name, to: null } },
    });
  }
}
