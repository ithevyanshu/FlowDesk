import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, exists, inArray, sql } from 'drizzle-orm';
import { FieldsService } from '../fields/fields.service.js';
import { LIST_FIELDS, moreOf } from '../fields/list-fields.js';
import type { Db } from '../database/db.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { auditLog, catalogItemApprovers, catalogItems, categories, groups, users } from '../database/schema.js';
import { isCustomer, type User } from '../users/user.js';
import type { CreateCatalogItemDto, UpdateCatalogItemDto } from './catalog.schemas.js';
import { ConfigRecorder } from '../config-sets/recorder.service.js';

type Changes = Record<string, { from: unknown; to: unknown }>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const isUniqueViolation = (e: unknown) =>
  (e as { code?: string })?.code === '23505' || (e as { cause?: { code?: string } })?.cause?.code === '23505';

const publicColumns = {
  id: catalogItems.id,
  name: catalogItems.name,
  description: catalogItems.description,
  categoryId: catalogItems.categoryId,
  defaultPriority: catalogItems.defaultPriority,
  requiresApproval: catalogItems.requiresApproval,
  formFields: catalogItems.formFields,
};

@Injectable()
export class CatalogService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly fields: FieldsService,
    private readonly recorder: ConfigRecorder,
  ) {}

  /** What requesters can order. It says an item needs approval only when there's someone to give it, as for a new request. */
  async listActive(user: User) {
    const approver = this.db
      .select({ one: sql`1` })
      .from(catalogItemApprovers)
      .innerJoin(users, eq(users.id, catalogItemApprovers.userId))
      .where(and(eq(catalogItemApprovers.catalogItemId, catalogItems.id), eq(users.active, true), sql`'approver' = any(${users.roles})`));
    const approved = sql<boolean>`${catalogItems.requiresApproval} and ${exists(approver)}`;
    if (isCustomer(user)) {
      const { id, name, description, formFields } = publicColumns;
      return this.db
        .select({ id, name, description, requiresApproval: approved, formFields })
        .from(catalogItems)
        .where(and(inOrg(catalogItems.orgId), eq(catalogItems.active, true), eq(catalogItems.visibility, 'customers')))
        .orderBy(asc(catalogItems.name));
    }
    return this.db.select({ ...publicColumns, requiresApproval: approved }).from(catalogItems).where(and(inOrg(catalogItems.orgId), eq(catalogItems.active, true))).orderBy(asc(catalogItems.name));
  }

  /** Every item with its fulfilment group, state and approval chain, for admins. */
  async listAll() {
    const [items, chains] = await Promise.all([
      this.db
        .select({ ...publicColumns, fulfilmentGroupId: catalogItems.fulfilmentGroupId, active: catalogItems.active, visibility: catalogItems.visibility, custom: catalogItems.custom, more: moreOf(LIST_FIELDS.catalog) })
        .from(catalogItems)
        .where(inOrg(catalogItems.orgId))
        .orderBy(asc(catalogItems.name)),
      this.db
        .select({ catalogItemId: catalogItemApprovers.catalogItemId, id: users.id, name: users.name, active: users.active })
        .from(catalogItemApprovers)
        .innerJoin(users, eq(users.id, catalogItemApprovers.userId))
        .where(inOrg(users.orgId))
        .orderBy(asc(catalogItemApprovers.step)),
    ]);
    return items.map((item) => ({
      ...item,
      approvers: chains.filter((a) => a.catalogItemId === item.id).map(({ id, name, active }) => ({ id, name, active })),
    }));
  }

  /**
   * The approvers a new request goes to, in order. Approvers who were
   * deactivated or lost the Approver role since the chain was set are left
   * out; with nobody left, the request is approved automatically.
   */
  async activeChain(catalogItemId: string) {
    const rows = await this.db
      .select({ id: users.id, name: users.name, active: users.active, roles: users.roles })
      .from(catalogItemApprovers)
      .innerJoin(users, eq(users.id, catalogItemApprovers.userId))
      .where(and(eq(catalogItemApprovers.catalogItemId, catalogItemId), inOrg(users.orgId)))
      .orderBy(asc(catalogItemApprovers.step));
    return rows.filter((u) => u.active && u.roles.includes('approver')).map(({ id, name }) => ({ id, name }));
  }

  async create(actorId: string, input: CreateCatalogItemDto) {
    const { approverIds = [], ...values } = input;
    await this.check(values, approverIds, !!values.requiresApproval);
    const custom = this.fields.prepare('catalog', { values: this.fields.valuesOf('catalog', values), custom: input.custom, scope: 'create' });
    try {
      return await this.db.transaction(async (tx) => {
        const [item] = await tx
          .insert(catalogItems)
          .values({ ...values, custom, orgId: orgId() })
          .returning();
        await this.setChain(tx, item.id, approverIds);
        await this.audit(tx, item.id, actorId, 'created', { name: { from: null, to: item.name } });
        await this.recorder.record(actorId, 'catalog_items', item.id, tx);
        return item;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('A catalog item with that name already exists');
      throw e;
    }
  }

  async update(actorId: string, id: string, input: UpdateCatalogItemDto) {
    const before = await this.db.query.catalogItems.findFirst({ where: and(eq(catalogItems.id, id), inOrg(catalogItems.orgId)) });
    if (!before) throw new NotFoundException('Catalog item not found');
    const { approverIds, ...values } = input;
    const chainBefore = (
      await this.db
        .select({ userId: catalogItemApprovers.userId })
        .from(catalogItemApprovers)
        .where(eq(catalogItemApprovers.catalogItemId, id))
        .orderBy(asc(catalogItemApprovers.step))
    ).map((r) => r.userId);
    const chain = approverIds ?? chainBefore;
    await this.check(values, approverIds ?? [], values.requiresApproval ?? before.requiresApproval, chain);
    const custom = this.fields.prepare('catalog', { values: this.fields.valuesOf('catalog', { ...before, ...values }), custom: input.custom, before: before.custom, scope: 'update' });
    if (input.custom) values.custom = custom;

    try {
      return await this.db.transaction(async (tx) => {
        const [after] = Object.keys(values).length
          ? await tx
              .update(catalogItems)
              .set(values)
              .where(and(eq(catalogItems.id, id), inOrg(catalogItems.orgId)))
              .returning()
          : [before];
        const changes: Changes = {};
        for (const key of Object.keys(values) as (keyof typeof values)[]) {
          if (key === 'custom') {
            Object.assign(changes, this.fields.describeChanges('catalog', before.custom, after.custom));
            continue;
          }
          const [from, to] = [before[key], after[key]];
          if (JSON.stringify(from) !== JSON.stringify(to)) changes[key] = { from: from ?? null, to: to ?? null };
        }
        if (approverIds && approverIds.join() !== chainBefore.join()) {
          await this.setChain(tx, id, approverIds);
          const names = await this.names([...chainBefore, ...approverIds]);
          changes.approvers = { from: chainBefore.map((u) => names.get(u)), to: approverIds.map((u) => names.get(u)) };
        }
        await this.audit(tx, id, actorId, 'updated', changes);
        await this.recorder.record(actorId, 'catalog_items', id, tx);
        return after;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('A catalog item with that name already exists');
      throw e;
    }
  }

  /** References exist, approvers are active Approvers, and approval has an approver. */
  private async check(
    values: Pick<CreateCatalogItemDto, 'categoryId' | 'fulfilmentGroupId'>,
    newApprovers: string[],
    requiresApproval: boolean,
    chain = newApprovers,
  ) {
    if (values.categoryId && !(await this.db.query.categories.findFirst({ where: and(eq(categories.id, values.categoryId), inOrg(categories.orgId)) }))) {
      throw new BadRequestException('Category not found');
    }
    if (values.fulfilmentGroupId && !(await this.db.query.groups.findFirst({ where: and(eq(groups.id, values.fulfilmentGroupId), inOrg(groups.orgId)) }))) {
      throw new BadRequestException('Fulfilment group not found');
    }
    if (newApprovers.length) {
      const found = await this.db
        .select()
        .from(users)
        .where(and(inArray(users.id, newApprovers), inOrg(users.orgId)));
      const bad = newApprovers.filter((id) => {
        const u = found.find((f) => f.id === id);
        return !u?.active || !u.roles.includes('approver');
      });
      if (bad.length) throw new BadRequestException('Approvers must be active users with the Approver role');
    }
    if (requiresApproval && !chain.length) {
      throw new BadRequestException('Pick at least one approver for an item that needs approval');
    }
  }

  private async setChain(tx: Tx, catalogItemId: string, approverIds: string[]) {
    await tx.delete(catalogItemApprovers).where(eq(catalogItemApprovers.catalogItemId, catalogItemId));
    if (approverIds.length) {
      await tx.insert(catalogItemApprovers).values(approverIds.map((userId, i) => ({ catalogItemId, userId, step: i + 1 })));
    }
  }

  private async names(ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(inArray(users.id, ids), inOrg(users.orgId)));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async audit(tx: Tx, entityId: string, actorId: string, action: string, changes: Changes) {
    if (!Object.keys(changes).length) return;
    await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'catalog_item', entityId, actorId, action, changes });
  }
}

