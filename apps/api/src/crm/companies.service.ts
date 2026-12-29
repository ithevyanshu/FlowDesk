import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, arrayOverlaps, asc, count, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { customFilterFields, filterSql, type FilterFields } from '../conditions/conditions.js';
import type { Db } from '../database/db.js';
import { auditLog, companies, COMPANY_STATUSES, contacts, users } from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { LIST_FIELDS, moreOf, sortsOf } from '../fields/list-fields.js';
import { nextNumber } from '../tenancy/numbers.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { sortOrder } from '../tickets/tickets.service.js';
import { isCustomer, type User } from '../users/user.js';
import { CompanyPolicy } from './crm.policies.js';
import type { CreateCompanyDto, ListCompaniesQuery, SimilarCompaniesQuery, UpdateCompanyDto } from './crm.schemas.js';
import { cleanDomain } from './domains.js';

type Row = typeof companies.$inferSelect;
type Edits = Record<string, { from: unknown; to: unknown }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
export const formatCompanyNumber = (n: number) => `ACC${String(n).padStart(7, '0')}`;

const owner = alias(users, 'owner');
const parent = alias(companies, 'parent');
const domainText = sql<string>`array_to_string(${companies.domains}, ', ')`;
/** How many people it has now: those who left don't count. */
const contactCount = sql<number>`(select count(*)::int from ${contacts} where ${contacts.companyId} = ${companies.id} and ${contacts.active})`;

/** Columns a company list sorts by, by the keys the web app's columns use. */
const COMPANY_SORTS = {
  number: companies.number,
  name: companies.name,
  status: companies.status,
  industry: companies.industry,
  website: companies.website,
  domains: domainText,
  owner: owner.name,
  parent: parent.name,
  contacts: contactCount,
  opened: companies.createdAt,
  updated: companies.updatedAt,
  sys_id: companies.id,
};
/** Fields a company list's condition filter offers, by the keys the web app's columns use. */
const COMPANY_FILTERS: FilterFields = {
  number: { kind: 'text', expr: companies.number },
  name: { kind: 'text', expr: companies.name },
  status: { kind: 'choice', expr: companies.status, choices: COMPANY_STATUSES },
  industry: { kind: 'text', expr: companies.industry },
  website: { kind: 'text', expr: companies.website },
  domains: { kind: 'text', expr: domainText },
  address: { kind: 'text', expr: companies.address },
  description: { kind: 'text', expr: companies.description },
  owner: { kind: 'text', expr: sql`(select ${users.name} from ${users} where ${users.id} = ${companies.ownerId})` },
  parent: { kind: 'text', expr: sql`(select p.name from ${companies} p where p.id = ${companies.parentId})` },
  contacts: { kind: 'number', expr: contactCount },
  opened: { kind: 'date', expr: companies.createdAt },
  updated: { kind: 'date', expr: companies.updatedAt },
};

/** What a short mention of a company holds. */
const BRIEF = { id: companies.id, number: companies.number, name: companies.name, status: companies.status };

/** The companies the workspace deals with. */
@Injectable()
export class CompaniesService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly fields: FieldsService,
  ) {}

  async create(user: User, input: CreateCompanyDto) {
    await this.authorizationService.authorize(CompanyPolicy, 'create', user);
    const { custom: added, parent: parentRef, ...given } = input;
    const person = input.ownerId ? await this.person(input.ownerId) : null;
    const above = parentRef ? await this.row(parentRef) : null;
    const values = { ...given, parentId: above?.id ?? null };
    const custom = this.fields.prepare('companies', { values: this.fields.valuesOf('companies', values), custom: added, state: input.status ?? 'prospect', scope: 'create' });
    const id = await this.db.transaction(async (tx) => {
      const number = formatCompanyNumber(await nextNumber(tx, 'company'));
      const [row] = await tx
        .insert(companies)
        .values({ ...values, orgId: orgId(), number, custom, createdById: user.id })
        .returning({ id: companies.id });
      await this.audit(tx, row.id, user.id, 'created', {
        name: { from: null, to: input.name },
        ...(person && { owner: { from: null, to: person.name } }),
        ...(above && { parent: { from: null, to: above.name } }),
      });
      return row.id;
    });
    return this.findOne(user, id);
  }

  async findAll(user: User, query: ListCompaniesQuery) {
    const where = await this.listWhere(user, query);
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          ...BRIEF,
          website: companies.website,
          domains: companies.domains,
          industry: companies.industry,
          custom: companies.custom,
          createdAt: companies.createdAt,
          updatedAt: companies.updatedAt,
          more: moreOf(LIST_FIELDS.companies),
          ownerName: owner.name,
          parentName: parent.name,
          contactCount,
        })
        .from(companies)
        .leftJoin(owner, eq(owner.id, companies.ownerId))
        .leftJoin(parent, eq(parent.id, companies.parentId))
        .where(where)
        .orderBy(...[sortOrder({ ...COMPANY_SORTS, ...sortsOf(LIST_FIELDS.companies) }, companies.custom, query), asc(companies.name), asc(companies.id)].filter((o) => !!o))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(companies).where(where),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** The companies a list shows, as a filter on `companies`. Exports use it too. */
  async listWhere(user: User, query: Omit<ListCompaniesQuery, 'page' | 'pageSize'>) {
    await this.authorizationService.authorize(CompanyPolicy, 'read', user);
    const filters: SQL[] = [inOrg(companies.orgId)];
    if (query.status?.length) filters.push(inArray(companies.status, query.status));
    if (query.owner === 'none') filters.push(isNull(companies.ownerId));
    else if (query.owner) filters.push(eq(companies.ownerId, query.owner === 'me' ? user.id : query.owner));
    if (query.q) {
      const like = likeContains(query.q);
      filters.push(or(ilike(companies.number, like), ilike(companies.name, like), ilike(companies.website, like), ilike(domainText, like))!);
    }
    const condition = filterSql(query.filter, { ...COMPANY_FILTERS, ...LIST_FIELDS.companies, ...customFilterFields(this.fields.fields('companies'), companies.custom) });
    if (condition) filters.push(condition);
    return and(...filters)!;
  }

  async findOne(user: User, ref: string) {
    await this.authorizationService.authorize(CompanyPolicy, 'read', user);
    const { id } = await this.row(ref);
    const [[row], parts] = await Promise.all([
      this.db
        .select({
          company: companies,
          owner: { id: owner.id, name: owner.name, email: owner.email },
          parent: { id: parent.id, number: parent.number, name: parent.name, status: parent.status },
        })
        .from(companies)
        .leftJoin(owner, eq(owner.id, companies.ownerId))
        .leftJoin(parent, eq(parent.id, companies.parentId))
        .where(eq(companies.id, id)),
      this.db.select(BRIEF).from(companies).where(eq(companies.parentId, id)).orderBy(asc(companies.name)),
    ]);
    const { orgId: _o, ownerId: _w, parentId: _p, createdById: _b, ...fields } = row.company;
    return {
      ...fields,
      owner: row.owner,
      parent: row.parent,
      /** The companies that are part of it. */
      parts,
      canEdit: await this.authorizationService.can(CompanyPolicy, 'update', user),
    };
  }

  async update(user: User, ref: string, input: UpdateCompanyDto) {
    await this.authorizationService.authorize(CompanyPolicy, 'update', user);
    const row = await this.row(ref);
    const before = await this.findOne(user, row.id);
    const set: Partial<Row> = {};
    const edits: Edits = {};
    for (const key of ['name', 'status', 'website', 'domains', 'industry', 'address', 'description'] as const) {
      const value = input[key];
      if (value === undefined || JSON.stringify(value) === JSON.stringify(row[key])) continue;
      set[key] = value as never;
      edits[key] = { from: row[key], to: value };
    }
    if (input.ownerId !== undefined && input.ownerId !== row.ownerId) {
      const person = input.ownerId ? await this.person(input.ownerId) : null;
      set.ownerId = person?.id ?? null;
      edits.owner = { from: before.owner?.name ?? null, to: person?.name ?? null };
    }
    if (input.parent !== undefined) {
      const above = input.parent ? await this.row(input.parent) : null;
      if ((above?.id ?? null) !== row.parentId) {
        if (above) await this.checkParent(row, above);
        set.parentId = above?.id ?? null;
        edits.parent = { from: before.parent?.name ?? null, to: above?.name ?? null };
      }
    }
    const after = { ...row, ...set };
    const custom = this.fields.prepare('companies', { values: this.fields.valuesOf('companies', after), custom: input.custom, before: row.custom, state: after.status, scope: 'update' });
    Object.assign(edits, this.fields.describeChanges('companies', row.custom, custom));
    if (input.custom) set.custom = custom;
    if (!Object.keys(edits).length) return before;
    await this.db.transaction(async (tx) => {
      await tx.update(companies).set(set).where(eq(companies.id, row.id));
      await this.audit(tx, row.id, user.id, 'updated', edits);
    });
    return this.findOne(user, row.id);
  }

  async activity(user: User, ref: string) {
    await this.authorizationService.authorize(CompanyPolicy, 'read', user);
    const { id } = await this.row(ref);
    return this.db
      .select({ id: auditLog.id, action: auditLog.action, changes: auditLog.changes, createdAt: auditLog.createdAt, actor: { id: users.id, name: users.name } })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(and(inOrg(auditLog.orgId), eq(auditLog.entityType, 'company'), eq(auditLog.entityId, id)))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id));
  }

  /** Companies that may be the same one: the same name, or an email domain in common. A warning, never a refusal. */
  async similar(user: User, query: SimilarCompaniesQuery) {
    await this.authorizationService.authorize(CompanyPolicy, 'read', user);
    const domains = query.domains.split(/[,\s]+/).flatMap((d) => cleanDomain(d) ?? []);
    const like = [...(query.name ? [this.byName(query.name)] : []), ...(domains.length ? [arrayOverlaps(companies.domains, domains)] : [])];
    if (!like.length) return [];
    return this.db
      .select({ ...BRIEF, domains: companies.domains })
      .from(companies)
      .where(and(inOrg(companies.orgId), or(...like), query.not ? ne(companies.id, query.not) : undefined))
      .orderBy(asc(companies.name))
      .limit(5);
  }

  /** The companies with exactly this name, whatever its capitals: imports find theirs by it. */
  named(name: string) {
    return this.db
      .select()
      .from(companies)
      .where(and(inOrg(companies.orgId), this.byName(name)));
  }

  /** A company of this workspace by id or number; 404 when there's none. */
  async row(ref: string) {
    const row = await this.db.query.companies.findFirst({ where: and(inOrg(companies.orgId), UUID.test(ref) ? eq(companies.id, ref) : eq(companies.number, ref.toUpperCase())) });
    if (!row) throw new NotFoundException(`No company ${ref}`);
    return row;
  }

  /** A company can't be part of itself, directly or through the ones above it. */
  private async checkParent(row: Row, above: Row) {
    const seen = new Set<string>();
    for (let at: Row | undefined = above; at && !seen.has(at.id); at = at.parentId ? await this.row(at.parentId) : undefined) {
      if (at.id === row.id) throw new BadRequestException(above.id === row.id ? 'A company can’t be part of itself' : `${above.name} is already part of ${row.name}`);
      seen.add(at.id);
    }
  }

  private byName(name: string) {
    return sql`lower(${companies.name}) = lower(${name.trim()})`;
  }

  private async person(id: string) {
    const person = await this.db.query.users.findFirst({ where: and(eq(users.id, id), inOrg(users.orgId)), columns: { id: true, name: true, active: true, roles: true } });
    if (!person?.active || isCustomer(person)) throw new BadRequestException('The owner must be an active person who works here');
    return person;
  }

  private audit(tx: Pick<Db, 'insert'>, entityId: string, actorId: string, action: string, changes: Edits) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'company', entityId, actorId, action, changes });
  }
}
