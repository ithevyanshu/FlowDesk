import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AccessService } from '../access/access.service.js';
import { ChangesService, type LinkedRecord } from '../changes/changes.service.js';
import { customFilterFields, filterSql, type FilterFields } from '../conditions/conditions.js';
import { CustomersService } from '../crm/customers.service.js';
import type { Db } from '../database/db.js';
import {
  ASSET_STATUSES,
  assetClasses,
  assetLinks,
  assetRelations,
  assets,
  auditLog,
  changes,
  companies,
  groups,
  problems,
  tickets,
  users,
  type AssetRelation,
} from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { LIST_FIELDS, moreOf, sortsOf } from '../fields/list-fields.js';
import { AssignmentService } from '../routing/assignment.service.js';
import { RoutingService } from '../routing/routing.service.js';
import { nextNumber } from '../tenancy/numbers.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { sortOrder } from '../tickets/tickets.service.js';
import type { User } from '../users/user.js';
import { AssetPolicy } from './asset.policy.js';
import { CARRIES_IMPACT, readAttributes, walk, type Relation } from './asset-graph.js';
import type { AssetClassDto, CreateAssetDto, ListAssetsQuery, RelationDto, UpdateAssetDto } from './assets.schemas.js';

type Row = typeof assets.$inferSelect;
type Edits = Record<string, { from: unknown; to: unknown }>;
type Tx = Pick<Db, 'insert' | 'update' | 'delete'>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
export const formatAssetTag = (n: number) => `AST${String(n).padStart(7, '0')}`;
const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === '23505' || (e as { cause?: { code?: string } })?.cause?.code === '23505';

const owner = alias(users, 'owner');

/** Columns an asset list sorts by, by the keys the web app's columns use. */
const ASSET_SORTS = {
  tag: assets.tag,
  name: assets.name,
  class: assetClasses.name,
  status: assets.status,
  serial: assets.serial,
  location: assets.location,
  owner: owner.name,
  group: groups.name,
  opened: assets.createdAt,
  updated: assets.updatedAt,
  sys_id: assets.id,
};
/** Fields an asset list's condition filter offers, by the keys the web app's columns use. */
export const ASSET_FILTERS: FilterFields = {
  tag: { kind: 'text', expr: assets.tag },
  name: { kind: 'text', expr: assets.name },
  class: { kind: 'text', expr: sql`(select ${assetClasses.name} from ${assetClasses} where ${assetClasses.id} = ${assets.classId})` },
  status: { kind: 'choice', expr: assets.status, choices: ASSET_STATUSES },
  serial: { kind: 'text', expr: assets.serial },
  location: { kind: 'text', expr: assets.location },
  description: { kind: 'text', expr: assets.description },
  owner: { kind: 'text', expr: sql`(select ${users.name} from ${users} where ${users.id} = ${assets.ownerId})` },
  group: { kind: 'text', expr: sql`(select ${groups.name} from ${groups} where ${groups.id} = ${assets.supportGroupId})` },
  opened: { kind: 'date', expr: assets.createdAt },
  updated: { kind: 'date', expr: assets.updatedAt },
};

/** What people who may see companies filter on besides. */
const COMPANY_FILTER: FilterFields = {
  company: { kind: 'text', expr: sql`(select ${companies.name} from ${companies} where ${companies.id} = ${assets.companyId})` },
};

/** What a short mention of an asset holds. */
const BRIEF = { id: assets.id, tag: assets.tag, name: assets.name, className: assetClasses.name, status: assets.status };
const LINK_COLUMN = { ticket: assetLinks.ticketId, change: assetLinks.changeId, problem: assetLinks.problemId } as const;
const linkValues = (record: LinkedRecord) => ({ [`${record.kind}Id`]: record.id }) as { ticketId?: string; changeId?: string; problemId?: string };

/** Configuration items: what the desk looks after, how they hang together, and the tickets about them. */
@Injectable()
export class AssetsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
    private readonly assignment: AssignmentService,
    private readonly routing: RoutingService,
    private readonly changes: ChangesService,
    private readonly customers: CustomersService,
  ) {}

  // ---------------------------------------------------------------- assets

  async create(user: User, input: CreateAssetDto) {
    await this.authorizationService.authorize(AssetPolicy, 'create', user);
    const { custom: added, attributes = {}, company: companyRef, ...given } = input;
    const type = await this.classOf(input.classId);
    const company = companyRef ? await this.customers.company(user, companyRef) : null;
    const values = { ...given, companyId: company?.id ?? null, attributes: this.attributes(type, attributes) };
    const person = input.ownerId ? await this.person(input.ownerId) : null;
    const group = input.supportGroupId ? await this.assignment.group(input.supportGroupId) : null;
    const state = input.status ?? 'in_use';
    const custom = this.fields.prepare('assets', { values: this.fields.valuesOf('assets', { ...values, tag: 'given' }), custom: added, state, scope: 'create' });
    const id = await this.tagged(input.tag, () =>
      this.db.transaction(async (tx) => {
        const tag = input.tag ?? (await this.nextTag(tx));
        const [row] = await tx
          .insert(assets)
          .values({ ...values, orgId: orgId(), tag, custom, createdById: user.id })
          .returning({ id: assets.id });
        await this.audit(tx, row.id, user.id, 'created', {
          class: { from: null, to: type.name },
          ...(person && { owner: { from: null, to: person.name } }),
          ...(group && { group: { from: null, to: group.name } }),
          ...(company && { company: { from: null, to: company.name } }),
        });
        return row.id;
      }),
    );
    return this.findOne(user, id);
  }

  async findAll(user: User, query: ListAssetsQuery) {
    const where = await this.listWhere(user, query);
    const sees = this.customers.sees(user).company;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          ...BRIEF,
          serial: assets.serial,
          location: assets.location,
          custom: assets.custom,
          createdAt: assets.createdAt,
          updatedAt: assets.updatedAt,
          more: moreOf(LIST_FIELDS.assets),
          ownerName: owner.name,
          groupName: groups.name,
          ...(sees && { companyName: companies.name }),
        })
        .from(assets)
        .innerJoin(assetClasses, eq(assetClasses.id, assets.classId))
        .leftJoin(owner, eq(owner.id, assets.ownerId))
        .leftJoin(groups, eq(groups.id, assets.supportGroupId))
        .leftJoin(companies, eq(companies.id, assets.companyId))
        .where(where)
        .orderBy(...[sortOrder({ ...ASSET_SORTS, ...sortsOf(LIST_FIELDS.assets), ...(sees && { company: companies.name }) }, assets.custom, query), asc(assets.name), asc(assets.id)].filter((o) => !!o))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(assets).where(where),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** The assets a list shows, as a filter on `assets`. Exports use it too. */
  async listWhere(user: User, query: Omit<ListAssetsQuery, 'page' | 'pageSize'>) {
    await this.authorizationService.authorize(AssetPolicy, 'read', user);
    const filters: SQL[] = [inOrg(assets.orgId)];
    if (query.status?.length) filters.push(inArray(assets.status, query.status));
    if (query.class) filters.push(eq(assets.classId, query.class));
    if (query.owner === 'none') filters.push(isNull(assets.ownerId));
    else if (query.owner) filters.push(eq(assets.ownerId, query.owner === 'me' ? user.id : query.owner));
    if (query.company) filters.push(eq(assets.companyId, (await this.customers.company(user, query.company)).id));
    if (query.group === 'mine') {
      const mine = await this.routing.groupIdsOf(user.id);
      filters.push(mine.length ? inArray(assets.supportGroupId, mine) : sql`false`);
    } else if (query.group) filters.push(eq(assets.supportGroupId, query.group));
    if (query.q) filters.push(or(ilike(assets.tag, likeContains(query.q)), ilike(assets.name, likeContains(query.q)), ilike(assets.serial, likeContains(query.q)))!);
    const condition = filterSql(query.filter, { ...ASSET_FILTERS, ...LIST_FIELDS.assets, ...(this.customers.sees(user).company && COMPANY_FILTER), ...customFilterFields(this.fields.fields('assets'), assets.custom) });
    if (condition) filters.push(condition);
    return and(...filters)!;
  }

  async findOne(user: User, ref: string) {
    await this.authorizationService.authorize(AssetPolicy, 'read', user);
    const { id } = await this.row(ref);
    const [row] = await this.db
      .select({
        asset: assets,
        class: { id: assetClasses.id, name: assetClasses.name, fields: assetClasses.fields },
        owner: { id: owner.id, name: owner.name, email: owner.email },
        group: { id: groups.id, name: groups.name },
        company: { id: companies.id, number: companies.number, name: companies.name },
      })
      .from(assets)
      .innerJoin(assetClasses, eq(assetClasses.id, assets.classId))
      .leftJoin(owner, eq(owner.id, assets.ownerId))
      .leftJoin(groups, eq(groups.id, assets.supportGroupId))
      .leftJoin(companies, eq(companies.id, assets.companyId))
      .where(eq(assets.id, id));
    const { orgId: _o, classId: _c, ownerId: _w, supportGroupId: _g, companyId: _co, createdById: _b, ...fields } = row.asset;
    const [relations, records, affects] = await Promise.all([this.relations(id), this.records(user, id), this.impact([id])]);
    return {
      ...fields,
      class: row.class,
      owner: row.owner,
      group: row.group,
      company: this.customers.sees(user).company ? row.company : null,
      relations,
      ...records,
      /** What stops working with it: everything that depends on it or runs on it, however far. */
      affects,
      canEdit: await this.authorizationService.can(AssetPolicy, 'update', user),
    };
  }

  async update(user: User, ref: string, input: UpdateAssetDto) {
    await this.authorizationService.authorize(AssetPolicy, 'update', user);
    const row = await this.row(ref);
    const before = await this.findOne(user, row.id);
    const { custom: added, attributes: given, ...plain } = input;
    const set: Partial<Row> = {};
    const edits: Edits = {};
    for (const key of ['tag', 'name', 'status', 'serial', 'location', 'description'] as const) {
      const value = plain[key];
      if (value === undefined || value === row[key]) continue;
      set[key] = value as never;
      edits[key] = { from: row[key], to: value };
    }
    const moved = input.classId && input.classId !== row.classId;
    const type = moved ? await this.classOf(input.classId!) : before.class;
    if (moved) {
      set.classId = type.id;
      edits.class = { from: before.class.name, to: type.name };
    }
    if (given || moved) {
      // Only the new class's fields stay: the ones both have keep their values.
      const values = this.attributes(type, { ...row.attributes, ...given });
      for (const f of type.fields) if (asText(values[f.key]) !== asText(row.attributes[f.key])) edits[f.label] = { from: row.attributes[f.key] ?? null, to: values[f.key] ?? null };
      if (JSON.stringify(values) !== JSON.stringify(row.attributes)) set.attributes = values;
    }
    if (input.ownerId !== undefined && input.ownerId !== row.ownerId) {
      const person = input.ownerId ? await this.person(input.ownerId) : null;
      set.ownerId = person?.id ?? null;
      edits.owner = { from: before.owner?.name ?? null, to: person?.name ?? null };
    }
    if (input.supportGroupId !== undefined && input.supportGroupId !== row.supportGroupId) {
      const group = input.supportGroupId ? await this.assignment.group(input.supportGroupId) : null;
      set.supportGroupId = group?.id ?? null;
      edits.group = { from: before.group?.name ?? null, to: group?.name ?? null };
    }
    if (input.company !== undefined) {
      const company = input.company ? await this.customers.company(user, input.company) : null;
      if ((company?.id ?? null) !== row.companyId) {
        if (!this.customers.sees(user).company) throw new ForbiddenException('You can’t set the customer');
        set.companyId = company?.id ?? null;
        edits.company = { from: before.company?.name ?? null, to: company?.name ?? null };
      }
    }
    const after = { ...row, ...set };
    const custom = this.fields.prepare('assets', { values: this.fields.valuesOf('assets', after), custom: added, before: row.custom, state: after.status, scope: 'update' });
    Object.assign(edits, this.fields.describeChanges('assets', row.custom, custom));
    if (added) set.custom = custom;
    if (!Object.keys(edits).length) return before;
    await this.tagged(input.tag, () =>
      this.db.transaction(async (tx) => {
        await tx.update(assets).set(set).where(eq(assets.id, row.id));
        await this.audit(tx, row.id, user.id, 'updated', edits);
      }),
    );
    return this.findOne(user, row.id);
  }

  async activity(user: User, ref: string) {
    await this.authorizationService.authorize(AssetPolicy, 'read', user);
    const { id } = await this.row(ref);
    return this.db
      .select({ id: auditLog.id, action: auditLog.action, changes: auditLog.changes, createdAt: auditLog.createdAt, actor: { id: users.id, name: users.name } })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(and(inOrg(auditLog.orgId), eq(auditLog.entityType, 'asset'), eq(auditLog.entityId, id)))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id));
  }

  // ---------------------------------------------------------------- relationships

  async relate(user: User, ref: string, input: RelationDto) {
    const { from, to } = await this.ends(user, ref, input);
    if (from.id === to.id) throw new BadRequestException('An asset can’t be related to itself');
    await this.db.transaction(async (tx) => {
      const added = await tx.insert(assetRelations).values({ fromId: from.id, toId: to.id, type: input.type }).onConflictDoNothing().returning({ id: assetRelations.fromId });
      if (added.length) await this.auditRelation(tx, user, from, to, input.type, 'related');
    });
    return this.findOne(user, ref);
  }

  async unrelate(user: User, ref: string, input: RelationDto) {
    const { from, to } = await this.ends(user, ref, input);
    await this.db.transaction(async (tx) => {
      const removed = await tx
        .delete(assetRelations)
        .where(and(eq(assetRelations.fromId, from.id), eq(assetRelations.toId, to.id), eq(assetRelations.type, input.type)))
        .returning({ id: assetRelations.fromId });
      if (!removed.length) throw new ConflictException('That relationship is gone already');
      await this.auditRelation(tx, user, from, to, input.type, 'unrelated');
    });
    return this.findOne(user, ref);
  }

  private async ends(user: User, ref: string, { asset, reverse }: RelationDto) {
    await this.authorizationService.authorize(AssetPolicy, 'update', user);
    const [one, other] = [await this.row(ref), await this.row(asset)];
    return reverse ? { from: other, to: one } : { from: one, to: other };
  }

  /** The assets around one, up to two steps either way, for the drawing. */
  async graph(user: User, ref: string) {
    await this.authorizationService.authorize(AssetPolicy, 'read', user);
    const { id } = await this.row(ref);
    const { via, relations } = await walk([id], (ids) => this.touching(ids), (r, from) => (from.has(r.fromId) ? r.toId : r.fromId), { steps: 2, limit: 60 });
    const nodes = await this.brief([...via.keys()]);
    return { root: id, nodes, relations };
  }

  /** Every asset that depends on these, directly or through others, and which one it was reached through. */
  private async impact(ids: string[]) {
    if (!ids.length) return [];
    const { via } = await walk(ids, (newest) => this.touching(newest, true), (r, from) => (from.has(r.toId) ? r.fromId : null), { steps: 10, limit: 200 });
    const reached = [...via].filter(([, from]) => from !== null);
    const found = new Map((await this.brief([...via.keys()])).map((a) => [a.id, a]));
    return reached.map(([id, from]) => ({ ...found.get(id)!, through: { tag: found.get(from!)!.tag, name: found.get(from!)!.name } })).filter((a) => a.status !== 'retired');
  }

  private touching(ids: string[], dependentsOnly = false): Promise<Relation[]> {
    return this.db
      .select({ fromId: assetRelations.fromId, toId: assetRelations.toId, type: assetRelations.type })
      .from(assetRelations)
      .where(
        dependentsOnly
          ? and(inArray(assetRelations.toId, ids), inArray(assetRelations.type, [...CARRIES_IMPACT]))
          : or(inArray(assetRelations.fromId, ids), inArray(assetRelations.toId, ids)),
      );
  }

  private brief(ids: string[]) {
    return this.db
      .select(BRIEF)
      .from(assets)
      .innerJoin(assetClasses, eq(assetClasses.id, assets.classId))
      .where(and(inArray(assets.id, ids), inOrg(assets.orgId)))
      .orderBy(asc(assets.name));
  }

  /** Both directions: what this asset is said to relate to, and what is said to relate to it. */
  private async relations(id: string) {
    const rows = await this.touching([id]);
    if (!rows.length) return [];
    const others = new Map((await this.brief(rows.map((r) => (r.fromId === id ? r.toId : r.fromId)))).map((a) => [a.id, a]));
    return rows
      .map((r) => ({ type: r.type, reverse: r.toId === id, asset: others.get(r.fromId === id ? r.toId : r.fromId)! }))
      .sort((a, b) => Number(a.reverse) - Number(b.reverse) || a.type.localeCompare(b.type) || a.asset.name.localeCompare(b.asset.name));
  }

  private async auditRelation(tx: Tx, user: User, from: Row, to: Row, type: AssetRelation, action: 'related' | 'unrelated') {
    const edit = (reverse: boolean, other: Row) => ({ relation: { from: null, to: type }, reverse: { from: null, to: reverse }, asset: { from: null, to: `${other.name} (${other.tag})` } });
    await this.audit(tx, from.id, user.id, action, edit(false, to));
    await this.audit(tx, to.id, user.id, action, edit(true, from));
  }

  // ---------------------------------------------------------------- tickets, changes and problems

  /** The assets a record is about, and what else goes down with them. */
  async linkedTo(user: User, record: string) {
    const target = await this.changes.readable(user, record);
    await this.authorizationService.authorize(AssetPolicy, 'read', user);
    const items = await this.db
      .select(BRIEF)
      .from(assetLinks)
      .innerJoin(assets, eq(assets.id, assetLinks.assetId))
      .innerJoin(assetClasses, eq(assetClasses.id, assets.classId))
      .where(eq(LINK_COLUMN[target.kind], target.id))
      .orderBy(asc(assets.name));
    const canLink = await this.changes.writable(user, record).then(
      () => true,
      () => false,
    );
    return { items, affects: await this.impact(items.map((a) => a.id)), canLink };
  }

  /** It takes write access to the record and read access to the asset: the asset itself doesn't change. */
  async link(user: User, ref: string, record: string) {
    const { asset, target } = await this.linking(user, ref, record);
    await this.db.transaction(async (tx) => {
      const added = await tx
        .insert(assetLinks)
        .values({ assetId: asset.id, ...linkValues(target) })
        .onConflictDoNothing()
        .returning({ id: assetLinks.id });
      if (added.length) await this.auditLink(tx, user, asset, target, true);
    });
    return this.linkedTo(user, record);
  }

  async unlink(user: User, ref: string, record: string) {
    const { asset, target } = await this.linking(user, ref, record);
    await this.db.transaction(async (tx) => {
      const removed = await tx
        .delete(assetLinks)
        .where(and(eq(assetLinks.assetId, asset.id), eq(LINK_COLUMN[target.kind], target.id)))
        .returning({ id: assetLinks.id });
      if (!removed.length) throw new ConflictException(`${asset.tag} isn’t linked to ${target.number}`);
      await this.auditLink(tx, user, asset, target, false);
    });
    return this.linkedTo(user, record);
  }

  private async linking(user: User, ref: string, record: string) {
    await this.authorizationService.authorize(AssetPolicy, 'read', user);
    const asset = await this.row(ref);
    return { asset, target: await this.changes.writable(user, record) };
  }

  private async auditLink(tx: Tx, user: User, asset: Row, target: LinkedRecord, linked: boolean) {
    const edit = (value: string) => (linked ? { from: null, to: value } : { from: value, to: null });
    await this.audit(tx, asset.id, user.id, linked ? 'linked' : 'unlinked', { record: edit(target.number) });
    await tx.insert(auditLog).values({
      orgId: orgId(),
      entityType: target.kind,
      entityId: target.id,
      actorId: user.id,
      action: linked ? 'asset_linked' : 'asset_unlinked',
      changes: { asset: edit(`${asset.name} (${asset.tag})`) },
    });
  }

  /** The tickets, changes and problems about an asset that this person may see, newest first. */
  private async records(user: User, assetId: string) {
    const readable = (await this.access.ticketReadFilter(user)) ?? sql`false`;
    const [ticketRows, changeRows, problemRows] = await Promise.all([
      this.db
        .select({ id: tickets.id, number: tickets.number, title: tickets.title, type: tickets.type, status: tickets.status, createdAt: tickets.createdAt })
        .from(assetLinks)
        .innerJoin(tickets, eq(tickets.id, assetLinks.ticketId))
        .where(and(eq(assetLinks.assetId, assetId), readable))
        .orderBy(desc(tickets.createdAt)),
      this.access.can(user, 'changes', 'read')
        ? this.db
            .select({ id: changes.id, number: changes.number, title: changes.title, status: changes.status, createdAt: changes.createdAt })
            .from(assetLinks)
            .innerJoin(changes, eq(changes.id, assetLinks.changeId))
            .where(eq(assetLinks.assetId, assetId))
            .orderBy(desc(changes.createdAt))
        : [],
      this.access.can(user, 'problems', 'read')
        ? this.db
            .select({ id: problems.id, number: problems.number, title: problems.title, status: problems.status, createdAt: problems.createdAt })
            .from(assetLinks)
            .innerJoin(problems, eq(problems.id, assetLinks.problemId))
            .where(eq(assetLinks.assetId, assetId))
            .orderBy(desc(problems.createdAt))
        : [],
    ]);
    return { tickets: ticketRows, changes: changeRows, problems: problemRows };
  }

  // ---------------------------------------------------------------- classes

  classes() {
    return this.db
      .select({
        id: assetClasses.id,
        name: assetClasses.name,
        fields: assetClasses.fields,
        active: assetClasses.active,
        count: sql<number>`(select count(*)::int from ${assets} a where a.class_id = ${assetClasses.id})`,
      })
      .from(assetClasses)
      .where(inOrg(assetClasses.orgId))
      .orderBy(asc(assetClasses.name));
  }

  /** Every class's fields in one list, for files: a key two classes share is one column. */
  async classFields() {
    const all = (await this.classes()).flatMap((c) => c.fields);
    return [...new Map(all.map((f) => [f.key, f])).values()];
  }

  async saveClass(user: User, id: string | null, input: AssetClassDto) {
    await this.authorizationService.authorize(AssetPolicy, 'manageClasses', user);
    const before = id ? await this.db.query.assetClasses.findFirst({ where: and(eq(assetClasses.id, id), inOrg(assetClasses.orgId)) }) : null;
    if (id && !before) throw new NotFoundException('Class not found');
    if (before?.active && !input.active && !(await this.anotherActive(before.id))) throw new BadRequestException('Keep at least one class in use');
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = before
          ? await tx.update(assetClasses).set(input).where(eq(assetClasses.id, before.id)).returning()
          : await tx
              .insert(assetClasses)
              .values({ orgId: orgId(), ...input })
              .returning();
        const edits = Object.fromEntries(
          (['name', 'active', 'fields'] as const)
            .filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(row[k]))
            .map((k) => {
              const show = (c: typeof row | null | undefined) => (!c ? null : k === 'fields' ? c.fields.map((f) => f.label) : c[k]);
              return [k, { from: show(before), to: show(row) }];
            }),
        );
        await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'asset_class', entityId: row.id, actorId: user.id, action: before ? 'updated' : 'created', changes: edits });
        return row;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(`There is already a class called ${input.name}`);
      throw e;
    }
  }

  private async anotherActive(id: string) {
    const [row] = await this.db
      .select({ n: count() })
      .from(assetClasses)
      .where(and(inOrg(assetClasses.orgId), eq(assetClasses.active, true), ne(assetClasses.id, id)));
    return row.n > 0;
  }

  private async classOf(id: string) {
    const row = await this.db.query.assetClasses.findFirst({ where: and(eq(assetClasses.id, id), inOrg(assetClasses.orgId)) });
    if (!row?.active) throw new BadRequestException('Class not found');
    return row;
  }

  // ---------------------------------------------------------------- helpers

  private attributes(type: Pick<typeof assetClasses.$inferSelect, 'fields'>, given: Record<string, unknown>) {
    const read = readAttributes(type.fields, given);
    if ('error' in read) throw new BadRequestException(read.error);
    return read.values;
  }

  /** The next free AST number: a tag someone typed by hand may have taken one. */
  private async nextTag(tx: Pick<Db, 'update' | 'select'>) {
    for (;;) {
      const tag = formatAssetTag(await nextNumber(tx, 'asset'));
      const [taken] = await tx.select({ id: assets.id }).from(assets).where(this.byTag(tag));
      if (!taken) return tag;
    }
  }

  private byTag(tag: string) {
    return and(inOrg(assets.orgId), sql`lower(${assets.tag}) = lower(${tag})`);
  }

  private async tagged<T>(tag: string | undefined, work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(`Another asset has the tag ${tag ?? ''}`.trim());
      throw e;
    }
  }

  private async person(id: string) {
    const person = await this.db.query.users.findFirst({ where: and(eq(users.id, id), inOrg(users.orgId)), columns: { id: true, name: true, active: true } });
    if (!person?.active) throw new BadRequestException('The owner must be an active person');
    return person;
  }

  private async row(ref: string) {
    const row = await this.db.query.assets.findFirst({ where: UUID.test(ref) ? and(eq(assets.id, ref), inOrg(assets.orgId)) : this.byTag(ref) });
    if (!row) throw new NotFoundException(`No asset ${ref}`);
    return row;
  }

  private audit(tx: Pick<Db, 'insert'>, entityId: string, actorId: string, action: string, edits: Edits) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'asset', entityId, actorId, action, changes: edits });
  }
}

const asText = (v: unknown) => (v === undefined || v === null ? '' : JSON.stringify(v));
