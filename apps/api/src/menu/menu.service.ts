import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { ConfigRecorder } from '../config-sets/recorder.service.js';
import type { Db } from '../database/db.js';
import { auditLog, menuSections } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { hasRole, usesDesk, type User } from '../users/user.js';
import type { MenuSectionDto, UpdateMenuSectionDto } from './menu.schemas.js';

type Tx = Pick<Db, 'insert' | 'update' | 'delete' | 'select' | 'execute'>;
const MOST = 20;

/** Sections admins add to the modules menu, each with topics that lead to a page or a website. */
@Injectable()
export class MenuService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly recorder: ConfigRecorder,
  ) {}

  /** All of them, in order: for admins, who set them up. */
  list() {
    return this.db
      .select({ id: menuSections.id, name: menuSections.name, roles: menuSections.roles, topics: menuSections.topics })
      .from(menuSections)
      .where(inOrg(menuSections.orgId))
      .orderBy(asc(menuSections.position), asc(menuSections.createdAt), asc(menuSections.id));
  }

  /** Those in someone's own menu. Only staff have one, and admins see every section. */
  async mine(user: User) {
    if (!usesDesk(user)) return [];
    const all = await this.list();
    return all
      .filter((s) => !s.roles.length || hasRole(user, 'admin') || s.roles.some((r) => user.roles.includes(r)))
      .map(({ id, name, topics }) => ({ id, name, topics }));
  }

  async create(actorId: string, input: MenuSectionDto) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const [{ n, last }] = await tx
        .select({ n: sql<number>`count(*)::int`, last: sql<number>`coalesce(max(${menuSections.position}), 0)::int` })
        .from(menuSections)
        .where(inOrg(menuSections.orgId));
      if (n >= MOST) throw new ConflictException(`There can be ${MOST} sections. Delete one first, or add topics to one you have`);
      await this.checkName(tx, input.name);
      const [row] = await tx.insert(menuSections).values({ ...input, orgId: orgId(), position: last + 1 }).returning({ id: menuSections.id });
      await this.recorder.record(actorId, 'menu_sections', row.id, tx);
      await this.audit(tx, row.id, actorId, 'created', { name: { from: null, to: input.name } });
    });
    return this.list();
  }

  async update(actorId: string, id: string, input: UpdateMenuSectionDto) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const row = await this.row(tx, id);
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of ['name', 'roles', 'topics'] as const)
        if (input[key] !== undefined && JSON.stringify(input[key]) !== JSON.stringify(row[key])) changes[key] = { from: row[key], to: input[key] };
      if (!Object.keys(changes).length) return;
      if (input.name) await this.checkName(tx, input.name, id);
      await tx.update(menuSections).set(input).where(eq(menuSections.id, id));
      await this.recorder.record(actorId, 'menu_sections', id, tx);
      await this.audit(tx, id, actorId, 'updated', changes);
    });
    return this.list();
  }

  async reorder(actorId: string, ids: string[]) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const now = await tx.select({ id: menuSections.id, name: menuSections.name }).from(menuSections).where(inOrg(menuSections.orgId)).orderBy(asc(menuSections.position), asc(menuSections.createdAt), asc(menuSections.id));
      if (ids.length !== now.length || new Set(ids).size !== ids.length || !now.every((s) => ids.includes(s.id))) throw new BadRequestException('Send every section once, in the order you want');
      if (ids.every((id, i) => id === now[i].id)) return;
      for (const [i, id] of ids.entries()) await tx.update(menuSections).set({ position: i + 1 }).where(eq(menuSections.id, id));
      await this.audit(tx, ids[0], actorId, 'reordered', { order: { from: now.map((s) => s.name), to: ids.map((id) => now.find((s) => s.id === id)!.name) } });
    });
    return this.list();
  }

  async remove(actorId: string, id: string) {
    await this.db.transaction(async (tx) => {
      const row = await this.row(tx, id);
      const snap = await this.recorder.before('menu_sections', id, tx);
      await tx.delete(menuSections).where(eq(menuSections.id, id));
      await this.recorder.recordDelete(actorId, 'menu_sections', id, snap, tx);
      await this.audit(tx, id, actorId, 'deleted', { name: { from: row.name, to: null } });
    });
    return this.list();
  }

  /** One change at a time in a workspace, so names, the order and the limit hold. */
  private lock(tx: Tx) {
    return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`menu:${orgId()}`}, 0))`);
  }

  private async row(tx: Tx, id: string) {
    const [row] = await tx.select().from(menuSections).where(and(inOrg(menuSections.orgId), eq(menuSections.id, id)));
    if (!row) throw new NotFoundException('No such section');
    return row;
  }

  private async checkName(tx: Tx, name: string, not?: string) {
    const [same] = await tx
      .select({ id: menuSections.id })
      .from(menuSections)
      .where(and(inOrg(menuSections.orgId), sql`lower(${menuSections.name}) = lower(${name})`, not ? ne(menuSections.id, not) : undefined));
    if (same) throw new ConflictException(`There’s a section called ${name} already`);
  }

  private audit(tx: Tx, entityId: string, actorId: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'menu_section', entityId, actorId, action, changes });
  }
}

