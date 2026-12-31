import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { contacts, users } from '../database/schema.js';
import { currentOrg, inOrg, orgId } from '../tenancy/tenant.js';
import { normalizeEmail } from './normalize-email.js';
import type { Availability, Role, User } from './user.js';

type UserRow = typeof users.$inferSelect;

/** Only `User` objects leave this class: password hashes stay inside. */
@Injectable()
export class UsersRepository {
  constructor(@InjectDrizzle() private readonly db: Db) {}

  async create(input: {
    email: string;
    name: string;
    roles?: Role[];
    passwordHash?: string | null;
    passwordChangeRequired?: boolean;
    emailVerified?: boolean;
  }): Promise<User> {
    const [row] = await this.db
      .insert(users)
      .values({
        orgId: orgId(),
        email: normalizeEmail(input.email),
        name: input.name.trim(),
        roles: input.roles ?? ['requester'],
        passwordHash: input.passwordHash ?? null,
        passwordChangeRequired: input.passwordChangeRequired ?? false,
        emailVerified: input.emailVerified ?? false,
      })
      .returning();
    return toUser(row);
  }

  /**
   * Active users only: a deactivated user loses access on their next request.
   * Within a workspace only its own people; before sign-in (reading the session) anyone.
   */
  async findById(id: string): Promise<User | null> {
    const org = currentOrg();
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, id), org ? eq(users.orgId, org) : undefined));
    return row?.active ? toUser(row) : null;
  }

  /** Across every workspace: an email address is one account. */
  async findByEmail(email: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.email, normalizeEmail(email)));
    return row ? toUser(row) : null;
  }

  /** For password sign-in only. Inactive users get no hash, so they cannot sign in. */
  async findCredentials(email: string): Promise<{ user: User; passwordHash: string | null } | null> {
    const [row] = await this.db.select().from(users).where(eq(users.email, normalizeEmail(email)));
    if (!row) return null;
    return { user: toUser(row), passwordHash: row.active ? row.passwordHash : null };
  }

  /** How many active admins the workspace has besides this person. */
  async otherActiveAdmins(userId: string) {
    const [row] = await this.db
      .select({ n: count() })
      .from(users)
      .where(and(inOrg(users.orgId), eq(users.active, true), ne(users.id, userId), sql`'admin' = any(${users.roles})`));
    return row?.n ?? 0;
  }

  async list(): Promise<(User & { active: boolean; custom: Record<string, unknown>; more: Record<string, unknown> })[]> {
    const rows = await this.db.select().from(users).where(inOrg(users.orgId)).orderBy(asc(users.name));
    return rows.map((row) => ({ ...toUser(row), active: row.active, custom: row.custom, more: { availability: row.availability, opened: row.createdAt, updated: row.updatedAt } }));
  }

  /** The contact each customer's account belongs to. */
  async contacts() {
    const rows = await this.db.select({ id: contacts.id, userId: contacts.userId }).from(contacts).where(and(inOrg(contacts.orgId), sql`${contacts.userId} is not null`));
    return new Map(rows.map((c) => [c.userId!, c.id]));
  }

  /** The values of the columns admins added; null when there is no such user. */
  async customOf(id: string): Promise<Record<string, unknown> | null> {
    const [row] = await this.db
      .select({ custom: users.custom })
      .from(users)
      .where(and(eq(users.id, id), inOrg(users.orgId)));
    return row?.custom ?? null;
  }

  async update(
    id: string,
    changes: { name?: string; roles?: Role[]; active?: boolean; availability?: Availability; custom?: Record<string, unknown> },
  ): Promise<User | null> {
    // A password-only change has nothing to set here: just look the user up.
    const [row] = Object.values(changes).some((v) => v !== undefined)
      ? await this.db
          .update(users)
          .set(changes)
          .where(and(eq(users.id, id), inOrg(users.orgId)))
          .returning()
      : await this.db
          .select()
          .from(users)
          .where(and(eq(users.id, id), inOrg(users.orgId)));
    return row ? toUser(row) : null;
  }

  /** `changeRequired` is left as it is unless given (a rehash on sign-in keeps it). */
  async updatePasswordHash(id: string, passwordHash: string, changeRequired?: boolean): Promise<void> {
    await this.db
      .update(users)
      .set({ passwordHash, ...(changeRequired === undefined ? {} : { passwordChangeRequired: changeRequired }) })
      // Signing in rehashes before the workspace is known: the id came from a password check.
      .where(and(eq(users.id, id), currentOrg() ? inOrg(users.orgId) : undefined));
  }
}

const toUser = ({ id, orgId, email, name, emailVerified, roles, passwordChangeRequired, availability }: UserRow): User => ({
  id,
  orgId,
  email,
  name,
  emailVerified,
  roles: [...roles],
  passwordChangeRequired,
  availability,
});
