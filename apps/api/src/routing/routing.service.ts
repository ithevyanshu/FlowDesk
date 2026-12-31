import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../database/db.js';
import { auditLog, catalogItems, categories, groupMembers, groups, users } from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { LIST_FIELDS, moreOf } from '../fields/list-fields.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { AccessService } from '../access/access.service.js';
import { isStaff, joinsGroups } from '../users/user.js';
import type { CreateCategoryDto, CreateGroupDto, UpdateCategoryDto, UpdateGroupDto } from './routing.schemas.js';
import { ConfigRecorder } from '../config-sets/recorder.service.js';

const manager = alias(users, 'manager');
type Changes = Record<string, { from: unknown; to: unknown }>;

/** Postgres unique_violation, wrapped by drizzle in `cause`. */
const isUniqueViolation = (e: unknown) =>
  (e as { code?: string; cause?: { code?: string } })?.code === '23505' ||
  (e as { cause?: { code?: string } })?.cause?.code === '23505';

@Injectable()
export class RoutingService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly fields: FieldsService,
    private readonly recorder: ConfigRecorder,
    private readonly access: AccessService,
  ) {}

  // ------------------------------------------------------------ routing rules

  /**
   * The group a new ticket goes to: the catalog item's fulfilment group for a
   * request, else the category's default group. Null leaves it New, and the triage group is told.
   */
  async routeFor(ticket: { categoryId?: string | null; catalogItemId?: string | null }): Promise<string | null> {
    if (ticket.catalogItemId) {
      const item = await this.db.query.catalogItems.findFirst({ where: and(eq(catalogItems.id, ticket.catalogItemId), inOrg(catalogItems.orgId)) });
      if (item?.fulfilmentGroupId) return item.fulfilmentGroupId;
    }
    if (ticket.categoryId) {
      const category = await this.db.query.categories.findFirst({ where: and(eq(categories.id, ticket.categoryId), inOrg(categories.orgId)) });
      if (category?.defaultGroupId) return category.defaultGroupId;
    }
    return null;
  }

  async isMember(groupId: string, userId: string) {
    const row = await this.db.query.groupMembers.findFirst({
      where: and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)),
    });
    return !!row;
  }

  /** What "my groups" means in the lists: those they're in, and those they manage. */
  async groupIdsOf(userId: string) {
    const [member, managed] = await Promise.all([
      this.db.select({ id: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, userId)),
      this.db.select({ id: groups.id }).from(groups).where(eq(groups.managerId, userId)),
    ]);
    return [...new Set([...member, ...managed].map((r) => r.id))];
  }

  // ------------------------------------------------------------ groups

  async listGroups() {
    const [rows, members] = await Promise.all([
      this.db
        .select({
          id: groups.id,
          name: groups.name,
          description: groups.description,
          email: groups.email,
          triage: groups.triage,
          custom: groups.custom,
          more: moreOf(LIST_FIELDS.groups),
          manager: { id: manager.id, name: manager.name },
        })
        .from(groups)
        .leftJoin(manager, eq(manager.id, groups.managerId))
        .where(inOrg(groups.orgId))
        .orderBy(asc(groups.name)),
      this.db
        .select({ groupId: groupMembers.groupId, id: users.id, name: users.name, email: users.email, active: users.active, availability: users.availability, roles: users.roles, orgId: users.orgId })
        .from(groupMembers)
        .innerJoin(users, eq(users.id, groupMembers.userId))
        .where(inOrg(users.orgId))
        .orderBy(asc(users.name)),
    ]);
    return rows.map((g) => ({
      ...g,
      members: members
        .filter((m) => m.groupId === g.id)
        .map(({ id, name, email, active, availability, roles, orgId }) => ({
          id,
          name,
          email,
          active,
          availability,
          // What a form may offer them for: each of these needs a role of its own.
          works: {
            tickets: isStaff({ roles }),
            problems: this.access.can({ roles, orgId }, 'problems', 'write'),
            changes: this.access.can({ roles, orgId }, 'changes', 'write'),
          },
        })),
    }));
  }

  async createGroup(actorId: string, input: CreateGroupDto) {
    if (input.managerId) await this.requireStaff(input.managerId, 'Manager');
    const custom = this.fields.prepare('groups', { values: this.fields.valuesOf('groups', input), custom: input.custom, scope: 'create' });
    try {
      const group = await this.db.transaction(async (tx) => {
        if (input.triage) await this.takeTriage(tx, actorId);
        const [row] = await tx
          .insert(groups)
          .values({ ...input, custom, orgId: orgId() })
          .returning();
        return row;
      });
      await this.audit('group', group.id, actorId, 'created', { name: { from: null, to: group.name } });
      await this.recorder.record(actorId, 'groups', group.id);
      return group;
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('A group with that name already exists');
      throw e;
    }
  }

  async updateGroup(actorId: string, id: string, input: UpdateGroupDto) {
    const before = await this.db.query.groups.findFirst({ where: and(eq(groups.id, id), inOrg(groups.orgId)) });
    if (!before) throw new NotFoundException('Group not found');
    if (input.managerId) await this.requireStaff(input.managerId, 'Manager');
    const custom = this.fields.prepare('groups', { values: this.fields.valuesOf('groups', { ...before, ...input }), custom: input.custom, before: before.custom, scope: 'update' });
    try {
      const after = await this.db.transaction(async (tx) => {
        if (input.triage && !before.triage) await this.takeTriage(tx, actorId);
        const [row] = await tx
          .update(groups)
          .set({ ...input, ...(input.custom && { custom }) })
          .where(and(eq(groups.id, id), inOrg(groups.orgId)))
          .returning();
        return row;
      });
      const changes = { ...diff(before, after, Object.keys(input).filter((k) => k !== 'custom')), ...this.fields.describeChanges('groups', before.custom, after.custom) };
      await this.audit('group', id, actorId, 'updated', changes);
      await this.recorder.record(actorId, 'groups', id);
      return after;
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('A group with that name already exists');
      throw e;
    }
  }

  async addMember(actorId: string, groupId: string, userId: string) {
    await this.requireGroup(groupId);
    const user = await this.db.query.users.findFirst({ where: and(eq(users.id, userId), inOrg(users.orgId)) });
    if (!user?.active || !joinsGroups(user)) throw new BadRequestException('Member must be an active agent, manager, admin, or problem, change or asset manager');
    const added = await this.db.insert(groupMembers).values({ groupId, userId }).onConflictDoNothing().returning();
    if (added.length) await this.audit('group', groupId, actorId, 'member_added', { member: { from: null, to: user.name } });
  }

  async removeMember(actorId: string, groupId: string, userId: string) {
    await this.requireGroup(groupId);
    const removed = await this.db
      .delete(groupMembers)
      .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
      .returning();
    if (!removed.length) return;
    const user = await this.db.query.users.findFirst({ where: and(eq(users.id, userId), inOrg(users.orgId)) });
    await this.audit('group', groupId, actorId, 'member_removed', { member: { from: user?.name ?? userId, to: null } });
  }

  // ------------------------------------------------------------ categories

  listCategories(includeInactive: boolean) {
    return this.db
      .select({
        id: categories.id,
        name: categories.name,
        description: categories.description,
        defaultGroupId: categories.defaultGroupId,
        active: categories.active,
        custom: categories.custom,
        more: moreOf(LIST_FIELDS.categories),
      })
      .from(categories)
      .where(and(inOrg(categories.orgId), includeInactive ? undefined : eq(categories.active, true)))
      .orderBy(asc(categories.sortOrder), asc(categories.name));
  }

  async createCategory(actorId: string, input: CreateCategoryDto) {
    if (input.defaultGroupId) await this.requireGroup(input.defaultGroupId);
    const custom = this.fields.prepare('categories', { values: this.fields.valuesOf('categories', input), custom: input.custom, scope: 'create' });
    try {
      const [category] = await this.db
        .insert(categories)
        .values({ ...input, custom, orgId: orgId() })
        .returning();
      await this.audit('category', category.id, actorId, 'created', { name: { from: null, to: category.name } });
      await this.recorder.record(actorId, 'categories', category.id);
      return category;
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('A category with that name already exists');
      throw e;
    }
  }

  async updateCategory(actorId: string, id: string, input: UpdateCategoryDto) {
    const before = await this.db.query.categories.findFirst({ where: and(eq(categories.id, id), inOrg(categories.orgId)) });
    if (!before) throw new NotFoundException('Category not found');
    if (input.defaultGroupId) await this.requireGroup(input.defaultGroupId);
    const custom = this.fields.prepare('categories', {
      values: this.fields.valuesOf('categories', { ...before, ...input }),
      custom: input.custom,
      before: before.custom,
      scope: 'update',
    });
    try {
      const [after] = await this.db
        .update(categories)
        .set({ ...input, ...(input.custom && { custom }) })
        .where(and(eq(categories.id, id), inOrg(categories.orgId)))
        .returning();
      const changes = { ...diff(before, after, Object.keys(input).filter((k) => k !== 'custom')), ...this.fields.describeChanges('categories', before.custom, after.custom) };
      if (changes.defaultGroupId) {
        // Record group names, not ids, so the trail stays readable.
        const ids = [before.defaultGroupId, after.defaultGroupId].filter((x): x is string => !!x);
        const names = new Map(
          (await this.db.select({ id: groups.id, name: groups.name }).from(groups).where(inArray(groups.id, ids))).map((g) => [g.id, g.name]),
        );
        delete changes.defaultGroupId;
        changes.defaultGroup = {
          from: before.defaultGroupId ? names.get(before.defaultGroupId) : null,
          to: after.defaultGroupId ? names.get(after.defaultGroupId) : null,
        };
      }
      await this.audit('category', id, actorId, 'updated', changes);
      await this.recorder.record(actorId, 'categories', id);
      return after;
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('A category with that name already exists');
      throw e;
    }
  }

  // ------------------------------------------------------------ helpers

  /** Off the group that has it, so another can. */
  private async takeTriage(tx: Pick<Db, 'update' | 'insert'>, actorId: string) {
    const had = await tx.update(groups).set({ triage: false }).where(and(inOrg(groups.orgId), eq(groups.triage, true))).returning({ id: groups.id });
    if (had.length) await tx.insert(auditLog).values(had.map(({ id }) => ({ orgId: orgId(), entityType: 'group', entityId: id, actorId, action: 'updated', changes: { triage: { from: true, to: false } } })));
  }

  private async requireGroup(id: string) {
    const group = await this.db.query.groups.findFirst({ where: and(eq(groups.id, id), inOrg(groups.orgId)) });
    if (!group) throw new BadRequestException('Group not found');
    return group;
  }

  private async requireStaff(userId: string, label: string) {
    const user = await this.db.query.users.findFirst({ where: and(eq(users.id, userId), inOrg(users.orgId)) });
    if (!user?.active || !isStaff(user)) throw new BadRequestException(`${label} must be an active agent, manager or admin`);
    return user;
  }

  private async audit(entityType: string, entityId: string, actorId: string, action: string, changes: Changes) {
    if (!Object.keys(changes).length) return;
    await this.db.insert(auditLog).values({ orgId: orgId(), entityType, entityId, actorId, action, changes });
  }
}

function diff<T extends Record<string, unknown>>(before: T, after: T, keys: string[]): Changes {
  const changes: Changes = {};
  for (const key of keys) {
    if (before[key] !== after[key]) changes[key] = { from: before[key] ?? null, to: after[key] ?? null };
  }
  return changes;
}
