import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Db } from '../database/db.js';
import { ACCESS_TABLES, auditLog, ROLES, tableAccess, type AccessLevel, type AccessTable, type Role } from '../database/schema.js';
import type { User } from '../users/user.js';
import { DEFAULT_ACCESS, FLOOR, RANK } from './access-defaults.js';

export type AccessMatrix = Record<AccessTable, Record<Role, AccessLevel>>;
/** The audit log keys entries by id; access rules have none of their own. */
const ACCESS_ENTITY = '00000000-0000-0000-0000-000000000000';

/**
 * Per-table access by role. Kept in memory and reloaded after each change, so policies can
 * ask on every request without a query. One API instance (the pilot), so the copy stays current.
 */
@Injectable()
export class AccessService implements OnModuleInit {
  private matrix: AccessMatrix = structuredClone(DEFAULT_ACCESS);

  constructor(@InjectDrizzle() private readonly db: Db) {}

  async onModuleInit() {
    await this.reload();
  }

  private async reload() {
    const next = structuredClone(DEFAULT_ACCESS);
    for (const row of await this.db.select().from(tableAccess)) {
      if (ACCESS_TABLES.includes(row.table)) next[row.table][row.role] = row.level;
    }
    for (const [table, roles] of Object.entries(FLOOR) as [AccessTable, Partial<Record<Role, AccessLevel>>][]) {
      for (const [role, floor] of Object.entries(roles) as [Role, AccessLevel][]) {
        if (RANK[next[table][role]] < RANK[floor]) next[table][role] = floor;
      }
    }
    this.matrix = next;
  }

  /** The widest level any of the user's roles has on the table. */
  level(user: User | null | undefined, table: AccessTable): AccessLevel {
    if (!user) return 'none';
    return user.roles.reduce<AccessLevel>((best, role) => (RANK[this.matrix[table][role]] > RANK[best] ? this.matrix[table][role] : best), 'none');
  }

  can(user: User | null | undefined, table: AccessTable, need: 'read' | 'write') {
    return RANK[this.level(user, table)] >= RANK[need];
  }

  /** Every table's level for this user: the web app shows and hides by it. */
  levelsFor(user: User): Record<AccessTable, AccessLevel> {
    return Object.fromEntries(ACCESS_TABLES.map((t) => [t, this.level(user, t)])) as Record<AccessTable, AccessLevel>;
  }

  all(): { matrix: AccessMatrix; defaults: AccessMatrix; floor: typeof FLOOR } {
    return { matrix: structuredClone(this.matrix), defaults: DEFAULT_ACCESS, floor: FLOOR };
  }

  /** Saves the levels given; a level under a role's floor is raised to it. */
  async save(actorId: string, changes: { table: AccessTable; role: Role; level: AccessLevel }[]) {
    const audit: Record<string, { from: unknown; to: unknown }> = {};
    const rows = changes
      .filter((c) => ROLES.includes(c.role))
      .map((c) => {
        const floor = FLOOR[c.table]?.[c.role];
        return floor && RANK[floor] > RANK[c.level] ? { ...c, level: floor } : c;
      });
    for (const c of rows) {
      const from = this.matrix[c.table][c.role];
      if (from !== c.level) audit[`${c.table}.${c.role}`] = { from, to: c.level };
    }
    if (!Object.keys(audit).length) return this.all();
    await this.db.transaction(async (tx) => {
      for (const c of rows) {
        await tx
          .insert(tableAccess)
          .values({ table: c.table, role: c.role, level: c.level })
          .onConflictDoUpdate({ target: [tableAccess.table, tableAccess.role], set: { level: c.level, updatedAt: new Date() } });
      }
      await tx.insert(auditLog).values({ entityType: 'table_access', entityId: ACCESS_ENTITY, actorId, action: 'updated', changes: audit });
    });
    await this.reload();
    return this.all();
  }
}
