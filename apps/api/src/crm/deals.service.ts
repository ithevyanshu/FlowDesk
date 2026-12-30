import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, eq, ilike, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AccessService } from '../access/access.service.js';
import { customFilterFields, filterSql, type FilterFields } from '../conditions/conditions.js';
import type { Db } from '../database/db.js';
import { activities, auditLog, companies, contacts, deals, dealStages, DEAL_STAGE_KINDS, users } from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { LIST_FIELDS, moreOf, sortsOf } from '../fields/list-fields.js';
import { nextNumber } from '../tenancy/numbers.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { sortOrder } from '../tickets/tickets.service.js';
import type { User } from '../users/user.js';
import { DealPolicy } from './crm.policies.js';
import { CustomersService } from './customers.service.js';
import { dayIn, daysBefore, quarterOf, TIME_ZONE } from './days.js';
import { DealStagesService, type Stage } from './deal-stages.service.js';
import type { CreateDealDto, DealSummaryQuery, ListDealsQuery, UpdateDealDto } from './deals.schemas.js';

type Row = typeof deals.$inferSelect;
type Edits = Record<string, { from: unknown; to: unknown }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
export const formatDealNumber = (n: number) => `OPP${String(n).padStart(7, '0')}`;

const owner = alias(users, 'owner');

/** Columns a deal list sorts by, by the keys the web app's columns use. */
const DEAL_SORTS = {
  number: deals.number,
  title: deals.title,
  stage: dealStages.position,
  value: deals.value,
  probability: dealStages.probability,
  close: deals.expectedClose,
  owner: owner.name,
  opened: deals.createdAt,
  updated: deals.updatedAt,
  closed: deals.closedAt,
  sys_id: deals.id,
};
const stageOf = (column: SQL.Aliased | SQL) => sql`(select ${column} from ${dealStages} where ${dealStages.id} = ${deals.stageId})`;
const COMPANY_NAME = sql`(select ${companies.name} from ${companies} where ${companies.id} = ${deals.companyId})`;
const CONTACT_NAME = sql`(select ${contacts.name} from ${contacts} where ${contacts.id} = ${deals.contactId})`;
/** Fields a deal list's condition filter offers, by the keys the web app's columns use. */
const DEAL_FILTERS: FilterFields = {
  number: { kind: 'text', expr: deals.number },
  title: { kind: 'text', expr: deals.title },
  stage: { kind: 'text', expr: stageOf(sql`${dealStages.name}`) },
  outcome: { kind: 'choice', expr: stageOf(sql`${dealStages.kind}`), choices: DEAL_STAGE_KINDS },
  value: { kind: 'number', expr: deals.value },
  owner: { kind: 'text', expr: sql`(select ${users.name} from ${users} where ${users.id} = ${deals.ownerId})` },
  lost_reason: { kind: 'text', expr: deals.lostReason },
  description: { kind: 'text', expr: deals.description },
  opened: { kind: 'date', expr: deals.createdAt },
  updated: { kind: 'date', expr: deals.updatedAt },
  closed: { kind: 'date', expr: deals.closedAt },
};

/** An open deal nobody has changed, or done anything about, in this long has gone quiet. */
export const QUIET_DAYS = 14;
const QUIET_SHOWN = 6;
/** The last day a deal was changed, or something on it was done. Planning something isn't doing it. */
const LAST_TOUCH = sql`greatest((${deals.updatedAt} at time zone ${TIME_ZONE})::date, (select max(${activities.doneOn}) from ${activities} where ${activities.dealId} = ${deals.id}))`;
/** How far back the win rate looks. */
const WIN_RATE_DAYS = 90;

const COLUMNS = {
  deal: deals,
  more: moreOf(LIST_FIELDS.deals),
  stage: { id: dealStages.id, name: dealStages.name, position: dealStages.position, probability: dealStages.probability, kind: dealStages.kind },
  company: { id: companies.id, number: companies.number, name: companies.name },
  contact: { id: contacts.id, name: contacts.name },
  owner: { id: owner.id, name: owner.name, email: owner.email },
};

/** What the workspace hopes to sell, to whom, and how far along it is. */
@Injectable()
export class DealsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
    private readonly customers: CustomersService,
    private readonly stages: DealStagesService,
  ) {}

  async create(user: User, input: CreateDealDto) {
    await this.authorizationService.authorize(DealPolicy, 'create', user);
    const { custom: added, company, contactId, stageId, ownerId, lostReason = '', ...given } = input;
    const stage = await this.stage(stageId);
    const chosen = await this.customers.chosen(user, { company, contactId }, { companyId: null, contactId: null });
    const holder = await this.newOwner(user, ownerId);
    const values = { ...given, companyId: chosen.companyId!, contactId: chosen.contactId ?? null, stageId: stage.id, ownerId: holder?.id ?? null, ...this.ending(stage, lostReason) };
    const custom = this.fields.prepare('deals', { values: this.fields.valuesOf('deals', values), custom: added, state: stage.kind, scope: 'create' });
    const [at] = await this.customers.named([values.companyId]);
    const id = await this.db.transaction(async (tx) => {
      const number = formatDealNumber(await nextNumber(tx, 'deal'));
      const [row] = await tx
        .insert(deals)
        .values({ ...values, orgId: orgId(), number, custom, createdById: user.id })
        .returning({ id: deals.id });
      await this.audit(tx, row.id, user.id, 'created', {
        title: { from: null, to: input.title },
        company: { from: null, to: at.name },
        stage: { from: null, to: stage.name },
        ...(values.value && { value: { from: null, to: values.value } }),
        ...(holder && { owner: { from: null, to: holder.name } }),
      });
      return row.id;
    });
    return this.show(user, id);
  }

  async findAll(user: User, query: ListDealsQuery) {
    const where = await this.listWhere(user, query);
    const sees = this.customers.sees(user);
    const sorts = { ...DEAL_SORTS, ...sortsOf(LIST_FIELDS.deals), ...(sees.company && { company: companies.name }), ...(sees.contact && { contact: contacts.name }) };
    const [rows, [{ total }], currency] = await Promise.all([
      this.joined()
        .where(where)
        .orderBy(...[sortOrder(sorts, deals.custom, query), sql`${deals.expectedClose} asc nulls last`, asc(deals.number)].filter((o) => !!o))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(deals).where(where),
      this.stages.currency(),
    ]);
    return { items: rows.map((r) => ({ ...this.shape(user, r, currency), more: r.more })), total, page: query.page, pageSize: query.pageSize };
  }

  /** How many deals the filters find in each stage, and what they add up to: the pipeline's lanes and the sales home page. */
  async summary(user: User, query: DealSummaryQuery) {
    const where = await this.listWhere(user, query);
    const [stages, currency, found] = await Promise.all([
      this.stages.list(),
      this.stages.currency(),
      this.db
        .select({ id: deals.stageId, count: count(), value: sql<string>`coalesce(sum(${deals.value}), 0)::text` })
        .from(deals)
        .where(where)
        .groupBy(deals.stageId),
    ]);
    return {
      currency,
      stages: stages.map((s) => {
        const at = found.find((f) => f.id === s.id);
        return { ...s, count: at?.count ?? 0, value: at?.value ?? '0' };
      }),
    };
  }

  /**
   * How this person's deals are going, or everyone's for those who see them all. The forecast is what
   * was won this quarter, plus each open deal due to close by its end at value times its stage's
   * chance: one past its date still counts, one without a date doesn't. Summed in the database, so
   * amounts stay exact.
   */
  async figures(user: User) {
    const where = await this.listWhere(user, {});
    const today = dayIn(new Date());
    const quarter = quarterOf(today);
    const since = daysBefore(today, WIN_RATE_DAYS);
    const closedOn = sql`(${deals.closedAt} at time zone ${TIME_ZONE})::date`;
    const open = sql`${dealStages.kind} = 'open'`;
    const wonNow = sql`${dealStages.kind} = 'won' and ${closedOn} >= ${quarter.from}::date`;
    const due = sql`${open} and ${deals.expectedClose} <= ${quarter.to}::date`;
    const total = (filter: SQL, amount: SQL = sql`${deals.value}`) => sql<string>`(coalesce(sum(${amount}) filter (where ${filter}), 0))::numeric(20, 2)::text`;
    const many = (filter: SQL) => sql<number>`(count(*) filter (where ${filter}))::int`;
    const quiet = await this.listWhere(user, { quiet: true });
    const [summary, [sums], quietDeals] = await Promise.all([
      this.summary(user, { kind: ['open'] }),
      this.db
        .select({
          openCount: many(open),
          openValue: total(open),
          wonCount: many(wonNow),
          wonValue: total(wonNow),
          dueCount: many(due),
          dueValue: total(due),
          weighted: total(due, sql`${deals.value} * ${dealStages.probability} / 100`),
          total: sql<string>`(coalesce(sum(case when ${wonNow} then ${deals.value} when ${due} then ${deals.value} * ${dealStages.probability} / 100 end), 0))::numeric(20, 2)::text`,
          undated: many(sql`${open} and ${deals.expectedClose} is null`),
          won: many(sql`${dealStages.kind} = 'won' and ${closedOn} > ${since}::date`),
          lost: many(sql`${dealStages.kind} = 'lost' and ${closedOn} > ${since}::date`),
        })
        .from(deals)
        .innerJoin(dealStages, eq(dealStages.id, deals.stageId))
        .where(where),
      this.db
        .select({
          id: deals.id,
          number: deals.number,
          title: deals.title,
          value: deals.value,
          owner: owner.name,
          lastTouch: sql<string>`${LAST_TOUCH}::text`,
          total: sql<number>`(count(*) over ())::int`,
        })
        .from(deals)
        .innerJoin(dealStages, eq(dealStages.id, deals.stageId))
        .leftJoin(owner, eq(owner.id, deals.ownerId))
        .where(quiet)
        .orderBy(LAST_TOUCH, asc(deals.number))
        .limit(QUIET_SHOWN),
    ]);
    return {
      currency: summary.currency,
      everyone: this.access.dealScope(user, 'read') === 'all',
      quarter,
      pipeline: { count: sums.openCount, value: sums.openValue, stages: summary.stages.filter((s) => s.kind === 'open') },
      forecast: { total: sums.total, won: { count: sums.wonCount, value: sums.wonValue }, open: { count: sums.dueCount, value: sums.dueValue, weighted: sums.weighted }, undated: sums.undated },
      winRate: { days: WIN_RATE_DAYS, won: sums.won, lost: sums.lost, percent: sums.won + sums.lost ? Math.round((sums.won / (sums.won + sums.lost)) * 100) : null },
      quiet: { days: QUIET_DAYS, total: quietDeals[0]?.total ?? 0, items: quietDeals.map(({ total: _t, ...d }) => d) },
    };
  }

  /** The deals a list shows, as a filter on `deals`: never more than the read rules let this person see. Exports use it too. */
  async listWhere(user: User, query: Omit<ListDealsQuery, 'page' | 'pageSize'>) {
    await this.authorizationService.authorize(DealPolicy, 'read', user);
    const sees = this.customers.sees(user);
    const filters: SQL[] = [inOrg(deals.orgId)];
    if (this.access.dealScope(user, 'read') !== 'all') filters.push(eq(deals.ownerId, user.id));
    if (query.kind?.length)
      filters.push(
        inArray(
          deals.stageId,
          this.db
            .select({ id: dealStages.id })
            .from(dealStages)
            .where(and(inOrg(dealStages.orgId), inArray(dealStages.kind, query.kind))),
        ),
      );
    if (query.stage?.length) filters.push(inArray(deals.stageId, query.stage));
    if (query.owner === 'none') filters.push(isNull(deals.ownerId));
    else if (query.owner) filters.push(eq(deals.ownerId, query.owner === 'me' ? user.id : query.owner));
    if (query.company) filters.push(eq(deals.companyId, (await this.customers.company(user, query.company)).id));
    if (query.contact) {
      if (!sees.contact) throw new ForbiddenException('You can’t see contacts');
      filters.push(eq(deals.contactId, query.contact));
    }
    if (query.closeBefore) filters.push(lt(deals.expectedClose, query.closeBefore));
    if (query.quiet) filters.push(sql`${stageOf(sql`${dealStages.kind}`)} = 'open'`, sql`${LAST_TOUCH} < ${daysBefore(dayIn(new Date()), QUIET_DAYS)}::date`);
    if (query.q) {
      const like = likeContains(query.q);
      filters.push(or(ilike(deals.number, like), ilike(deals.title, like), ...(sees.company ? [sql`${COMPANY_NAME} ilike ${like}`] : []))!);
    }
    const condition = filterSql(query.filter, {
      ...DEAL_FILTERS,
      ...LIST_FIELDS.deals,
      ...(sees.company && { company: { kind: 'text' as const, expr: COMPANY_NAME } }),
      ...(sees.contact && { contact: { kind: 'text' as const, expr: CONTACT_NAME } }),
      ...customFilterFields(this.fields.fields('deals'), deals.custom),
    });
    if (condition) filters.push(condition);
    return and(...filters)!;
  }

  async findOne(user: User, ref: string) {
    return this.show(user, (await this.row(user, ref)).id);
  }

  async update(user: User, ref: string, input: UpdateDealDto) {
    const row = await this.row(user, ref);
    await this.authorizationService.authorize(DealPolicy, 'update', user, row);
    const before = await this.loaded(row.id);
    const set: Partial<Row> = {};
    const edits: Edits = {};
    for (const key of ['title', 'value', 'expectedClose', 'description'] as const) {
      const value = input[key];
      if (value === undefined || value === row[key]) continue;
      set[key] = value as never;
      edits[key] = { from: row[key], to: value };
    }

    const { company, contactId } = input;
    if (company !== undefined || contactId !== undefined) {
      const chosen = await this.customers.chosen(user, { company, contactId }, row);
      if (chosen.companyId) {
        const [at] = await this.customers.named([chosen.companyId]);
        edits.company = { from: before.company.name, to: at.name };
      }
      // Its id, not its name: erasing the contact then leaves nothing here.
      if (chosen.contactId !== undefined) edits.contact = { from: row.contactId, to: chosen.contactId };
      Object.assign(set, chosen);
    }

    if (input.ownerId !== undefined && input.ownerId !== row.ownerId) {
      const holder = await this.newOwner(user, input.ownerId);
      set.ownerId = holder?.id ?? null;
      edits.owner = { from: before.owner?.name ?? null, to: holder?.name ?? null };
    }

    const stage = input.stageId && input.stageId !== row.stageId ? await this.stage(input.stageId) : before.stage;
    if (stage.id !== row.stageId || input.lostReason !== undefined) {
      const ending = this.ending(stage, input.lostReason ?? row.lostReason, stage.kind === before.stage.kind ? row.closedAt : null, stage.kind !== before.stage.kind && input.lostReason === undefined);
      if (stage.id !== row.stageId) {
        set.stageId = stage.id;
        edits.stage = { from: before.stage.name, to: stage.name };
      }
      if (ending.lostReason !== row.lostReason) edits.lostReason = { from: row.lostReason || null, to: ending.lostReason || null };
      Object.assign(set, ending);
    }

    const after = { ...row, ...set };
    const custom = this.fields.prepare('deals', { values: this.fields.valuesOf('deals', after), custom: input.custom, before: row.custom, state: stage.kind, scope: 'update' });
    Object.assign(edits, this.fields.describeChanges('deals', row.custom, custom));
    if (input.custom) set.custom = custom;
    if (Object.keys(edits).length)
      await this.db.transaction(async (tx) => {
        await tx.update(deals).set(set).where(eq(deals.id, row.id));
        // What its owner still had to do goes along with it: they may not even see it any more.
        if (set.ownerId && row.ownerId)
          await tx
            .update(activities)
            .set({ ownerId: set.ownerId, remindedAt: null })
            .where(and(eq(activities.dealId, row.id), eq(activities.ownerId, row.ownerId), isNull(activities.doneOn)));
        await this.audit(tx, row.id, user.id, 'updated', edits);
      });
    return this.show(user, row.id);
  }

  async activity(user: User, ref: string) {
    const { id } = await this.row(user, ref);
    const entries = await this.db
      .select({ id: auditLog.id, action: auditLog.action, changes: auditLog.changes, createdAt: auditLog.createdAt, actor: { id: users.id, name: users.name } })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(and(inOrg(auditLog.orgId), eq(auditLog.entityType, 'deal'), eq(auditLog.entityId, id)))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id));
    const sees = this.customers.sees(user);
    const ids = entries.flatMap((e) => [e.changes?.contact?.from, e.changes?.contact?.to]).filter((c) => typeof c === 'string');
    const names = await this.customers.contactNames(ids);
    const name = (contact: unknown) => (typeof contact === 'string' ? (names.get(contact) ?? null) : null);
    return entries.flatMap((e) => {
      const { company, contact, ...changes } = e.changes ?? {};
      if (company && sees.company) changes.company = company;
      if (contact && sees.contact) changes.contact = { from: name(contact.from), to: name(contact.to) };
      return e.action === 'updated' && !Object.keys(changes).length ? [] : [{ ...e, changes }];
    });
  }

  /** Who a deal can belong to: everyone who may see deals, for those who hand them out; otherwise only oneself. */
  async owners(user: User) {
    await this.authorizationService.authorize(DealPolicy, 'read', user);
    if (!(await this.authorizationService.can(DealPolicy, 'assign', user))) return [{ id: user.id, name: user.name, email: user.email }];
    const people = await this.db
      .select({ id: users.id, name: users.name, email: users.email, roles: users.roles })
      .from(users)
      .where(and(inOrg(users.orgId), eq(users.active, true)))
      .orderBy(asc(users.name));
    return people.filter((p) => this.worksDeals(p)).map(({ roles: _r, ...p }) => p);
  }

  /** A deal this person may see, by id or number; 404 for the others too, so nobody learns they exist. */
  async row(user: User, ref: string) {
    await this.authorizationService.authorize(DealPolicy, 'read', user);
    const row = await this.db.query.deals.findFirst({ where: and(inOrg(deals.orgId), UUID.test(ref) ? eq(deals.id, ref) : eq(deals.number, ref.toUpperCase())) });
    if (!row || !(await this.authorizationService.can(DealPolicy, 'view', user, row))) throw new NotFoundException(`No deal ${ref}`);
    return row;
  }

  private joined() {
    return this.db
      .select(COLUMNS)
      .from(deals)
      .innerJoin(dealStages, eq(dealStages.id, deals.stageId))
      .innerJoin(companies, eq(companies.id, deals.companyId))
      .leftJoin(contacts, eq(contacts.id, deals.contactId))
      .leftJoin(owner, eq(owner.id, deals.ownerId))
      .$dynamic();
  }

  private async loaded(id: string) {
    const [row] = await this.joined().where(eq(deals.id, id));
    return row;
  }

  private async show(user: User, id: string) {
    const [row, currency] = await Promise.all([this.loaded(id), this.stages.currency()]);
    return { ...this.shape(user, row, currency), canAssign: await this.authorizationService.can(DealPolicy, 'assign', user) };
  }

  /** A deal as this person may see it: without its customer, for someone who may not see those. */
  private shape(user: User, row: Awaited<ReturnType<DealsService['loaded']>>, currency: string) {
    const { orgId: _o, companyId: _c, contactId: _t, stageId: _s, ownerId: _w, createdById: _b, ...fields } = row.deal;
    const sees = this.customers.sees(user);
    return {
      ...fields,
      currency,
      stage: row.stage,
      company: sees.company ? row.company : null,
      contact: sees.contact ? row.contact : null,
      owner: row.owner,
      canEdit: this.access.canDeal(user, 'write', row.deal),
    };
  }

  /** The stage chosen, or for a new deal where nothing was, the first open one. */
  private async stage(id?: string): Promise<Stage> {
    const stages = await this.stages.list();
    const stage = id ? stages.find((s) => s.id === id) : stages.find((s) => s.kind === 'open');
    if (stage) return stage;
    if (id) throw new BadRequestException('No such stage');
    throw new ConflictException('There are no stages for deals to go through yet: an admin sets them up');
  }

  /** What a stage says about how a deal ended: when, and why when it was lost. */
  private ending(stage: Stage, reason: string, closedAt: Date | null = null, stale = false) {
    // A reason from the last time it was lost doesn't explain this one, and an open deal has none.
    const lostReason = stage.kind === 'lost' && !stale ? reason : '';
    if (stage.kind === 'lost' && !lostReason) throw new BadRequestException('Say why it was lost');
    return { lostReason, closedAt: stage.kind === 'open' ? null : (closedAt ?? new Date()) };
  }

  /** Whoever adds a deal owns it, unless they may hand deals to others and say who. */
  private async newOwner(user: User, id: string | null | undefined) {
    if (id === undefined) return this.worksDeals(user) ? user : null;
    if (id !== user.id && !(await this.authorizationService.can(DealPolicy, 'assign', user))) throw new ForbiddenException('Only someone who works every deal can give one to somebody else');
    if (!id) return null;
    const person = await this.db.query.users.findFirst({ where: and(eq(users.id, id), inOrg(users.orgId)), columns: { id: true, name: true, active: true, roles: true } });
    if (!person?.active) throw new BadRequestException('The owner must be an active person');
    if (!this.worksDeals(person)) throw new BadRequestException(`${person.name} can’t see deals: give them the Sales or Sales manager role first`);
    return person;
  }

  private worksDeals(person: Pick<User, 'id' | 'roles'>) {
    return this.access.can({ ...person, orgId: orgId() } as User, 'deals', 'read');
  }

  private audit(tx: Pick<Db, 'insert'>, entityId: string, actorId: string, action: string, changes: Edits) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'deal', entityId, actorId, action, changes });
  }
}
