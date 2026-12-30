import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, arrayContains, asc, count, eq, ilike, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { customFilterFields, filterSql, type FilterFields } from '../conditions/conditions.js';
import type { Db } from '../database/db.js';
import { activities, auditLog, companies, contacts, notifications, salesDocuments, users } from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { LIST_FIELDS, moreOf, sortsOf } from '../fields/list-fields.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { sortOrder } from '../tickets/tickets.service.js';
import { normalizeEmail } from '../users/normalize-email.js';
import { isCustomer, type User } from '../users/user.js';
import { UserPolicy } from '../users/user.policy.js';
import { CompaniesService } from './companies.service.js';
import { CompanyPolicy, ContactPolicy } from './crm.policies.js';
import type { CreateContactDto, ListContactsQuery, SimilarContactsQuery, UpdateContactDto } from './crm.schemas.js';
import { workDomain } from './domains.js';

type Row = typeof contacts.$inferSelect;
type Edits = Record<string, { from: unknown; to: unknown }>;

const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === '23505' || (e as { cause?: { code?: string } })?.cause?.code === '23505';

/** Columns a contact list sorts by, by the keys the web app's columns use. */
const CONTACT_SORTS = {
  name: contacts.name,
  email: contacts.email,
  phone: contacts.phone,
  job_title: contacts.jobTitle,
  company: companies.name,
  active: contacts.active,
  opened: contacts.createdAt,
  updated: contacts.updatedAt,
  sys_id: contacts.id,
};
/** Fields a contact list's condition filter offers, by the keys the web app's columns use. */
const CONTACT_FILTERS: FilterFields = {
  name: { kind: 'text', expr: contacts.name },
  email: { kind: 'text', expr: contacts.email },
  phone: { kind: 'text', expr: contacts.phone },
  job_title: { kind: 'text', expr: contacts.jobTitle },
  company: { kind: 'text', expr: sql`(select ${companies.name} from ${companies} where ${companies.id} = ${contacts.companyId})` },
  active: { kind: 'boolean', expr: contacts.active },
  no_email: { kind: 'boolean', expr: contacts.noEmail },
  no_phone: { kind: 'boolean', expr: contacts.noPhone },
  notes: { kind: 'text', expr: contacts.notes },
  opened: { kind: 'date', expr: contacts.createdAt },
  updated: { kind: 'date', expr: contacts.updatedAt },
};

/** The people at the companies the workspace deals with. */
@Injectable()
export class ContactsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly fields: FieldsService,
    private readonly companies: CompaniesService,
  ) {}

  async create(user: User, input: CreateContactDto) {
    await this.authorizationService.authorize(ContactPolicy, 'create', user);
    const { custom: added, company: companyRef, ...given } = input;
    const company = companyRef ? await this.companies.row(companyRef) : null;
    if (input.userId) await this.account(input.userId);
    const values = { ...given, companyId: company?.id ?? null };
    const custom = this.fields.prepare('contacts', { values: this.fields.valuesOf('contacts', values), custom: added, scope: 'create' });
    const id = await this.linked(() =>
      this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(contacts)
          .values({ ...values, orgId: orgId(), custom, createdById: user.id })
          .returning({ id: contacts.id });
        await this.audit(tx, row.id, user.id, 'created', company ? { company: { from: null, to: company.name } } : {});
        return row.id;
      }),
    );
    return this.findOne(user, id);
  }

  async findAll(user: User, query: ListContactsQuery) {
    const where = await this.listWhere(user, query);
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: contacts.id,
          name: contacts.name,
          email: contacts.email,
          phone: contacts.phone,
          jobTitle: contacts.jobTitle,
          noEmail: contacts.noEmail,
          noPhone: contacts.noPhone,
          active: contacts.active,
          custom: contacts.custom,
          createdAt: contacts.createdAt,
          updatedAt: contacts.updatedAt,
          more: moreOf(LIST_FIELDS.contacts),
          company: { id: companies.id, number: companies.number, name: companies.name },
        })
        .from(contacts)
        .leftJoin(companies, eq(companies.id, contacts.companyId))
        .where(where)
        .orderBy(...[sortOrder({ ...CONTACT_SORTS, ...sortsOf(LIST_FIELDS.contacts) }, contacts.custom, query), asc(contacts.name), asc(contacts.id)].filter((o) => !!o))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(contacts).where(where),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** The contacts a list shows, as a filter on `contacts`. Exports use it too. */
  async listWhere(user: User, query: Omit<ListContactsQuery, 'page' | 'pageSize'>) {
    await this.authorizationService.authorize(ContactPolicy, 'read', user);
    const filters: SQL[] = [inOrg(contacts.orgId)];
    if (query.active !== undefined) filters.push(eq(contacts.active, query.active));
    if (query.company === 'none') filters.push(isNull(contacts.companyId));
    else if (query.company) filters.push(eq(contacts.companyId, (await this.companies.row(query.company)).id));
    if (query.q) {
      const like = likeContains(query.q);
      filters.push(
        or(
          ilike(contacts.name, like),
          ilike(contacts.email, like),
          ilike(contacts.phone, like),
          sql`exists (select 1 from ${companies} where ${companies.id} = ${contacts.companyId} and ${companies.name} ilike ${like})`,
        )!,
      );
    }
    const condition = filterSql(query.filter, { ...CONTACT_FILTERS, ...LIST_FIELDS.contacts, ...customFilterFields(this.fields.fields('contacts'), contacts.custom) });
    if (condition) filters.push(condition);
    return and(...filters)!;
  }

  async findOne(user: User, id: string) {
    await this.authorizationService.authorize(ContactPolicy, 'read', user);
    const [row] = await this.db
      .select({
        contact: contacts,
        company: { id: companies.id, number: companies.number, name: companies.name, status: companies.status },
        account: { id: users.id, name: users.name, email: users.email },
        portal: sql<boolean>`coalesce('customer' = any(${users.roles}) and ${users.active} and ${users.passwordHash} is not null, false)`,
      })
      .from(contacts)
      .leftJoin(companies, eq(companies.id, contacts.companyId))
      .leftJoin(users, eq(users.id, contacts.userId))
      .where(and(eq(contacts.id, id), inOrg(contacts.orgId)));
    if (!row) throw new NotFoundException('No such contact');
    const { orgId: _o, companyId: _c, userId: _u, createdById: _b, seesCompanyTickets, ...fields } = row.contact;
    const erased = !!row.contact.erasedAt;
    const [canEdit, canErase, canManage] = await Promise.all([
      this.authorizationService.can(ContactPolicy, 'update', user),
      this.authorizationService.can(ContactPolicy, 'erase', user),
      this.authorizationService.can(UserPolicy, 'manage', user),
    ]);
    return {
      ...fields,
      company: row.company,
       account: row.account,
      /** Whether they sign in to the customer portal, and what they see there. */
      portal: row.portal ? { companyTickets: seesCompanyTickets } : null,
      canEdit: canEdit && !erased,
      canErase: canErase && !erased,
      canManagePortal: canEdit && canManage && !erased,
    };
  }

  async update(user: User, id: string, input: UpdateContactDto) {
    await this.authorizationService.authorize(ContactPolicy, 'update', user);
    const row = await this.row(id);
    if (row.erasedAt) throw new ConflictException('This contact was erased. Add them again as a new contact.');
    const before = await this.findOne(user, id);
    const set: Partial<Row> = {};
    const edits: Edits = {};
    for (const key of ['name', 'email', 'phone', 'jobTitle', 'noEmail', 'noPhone', 'active', 'notes'] as const) {
      const value = input[key];
      if (value === undefined || value === row[key]) continue;
      set[key] = value as never;
      edits[key] = { from: row[key], to: value };
    }
    if (input.company !== undefined) {
      const company = input.company ? await this.companies.row(input.company) : null;
      if ((company?.id ?? null) !== row.companyId) {
        set.companyId = company?.id ?? null;
        edits.company = { from: before.company?.name ?? null, to: company?.name ?? null };
        // Seeing a whole company's tickets was allowed for the company they were at, not the next one.
        if (row.seesCompanyTickets) {
          set.seesCompanyTickets = false;
          edits.seesCompanyTickets = { from: true, to: false };
        }
      }
    }
    if (input.userId !== undefined && input.userId !== row.userId) {
      if (before.portal) throw new ConflictException('They sign in to the customer portal with this account. Remove their portal access first');
      const account = input.userId ? await this.account(input.userId) : null;
      set.userId = account?.id ?? null;
      edits.account = { from: before.account?.name ?? null, to: account?.name ?? null };
    }
    const after = { ...row, ...set };
    const custom = this.fields.prepare('contacts', { values: this.fields.valuesOf('contacts', after), custom: input.custom, before: row.custom, scope: 'update' });
    Object.assign(edits, this.fields.describeChanges('contacts', row.custom, custom));
    if (input.custom) set.custom = custom;
    if (!Object.keys(edits).length) return before;
    await this.linked(() =>
      this.db.transaction(async (tx) => {
        // Not onto a contact erased since it was read: that would bring the data back.
        const saved = await tx
          .update(contacts)
          .set(set)
          .where(and(eq(contacts.id, id), isNull(contacts.erasedAt)))
          .returning({ id: contacts.id });
        if (!saved.length) throw new ConflictException('This contact was erased. Add them again as a new contact.');
        await this.audit(tx, id, user.id, 'updated', edits);
      }),
    );
    return this.findOne(user, id);
  }

  async activity(user: User, id: string) {
    await this.authorizationService.authorize(ContactPolicy, 'read', user);
    await this.row(id);
    return this.db
      .select({ id: auditLog.id, action: auditLog.action, changes: auditLog.changes, createdAt: auditLog.createdAt, actor: { id: users.id, name: users.name } })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(this.history(id))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id));
  }

  /**
   * Someone asked to be forgotten: their details go from the contact, and what they were changed
   * from and to goes from its history. The row stays, nameless, for what points at it. Database
   * backups and files exported earlier still hold them. An account that was only theirs as a
   * customer is emptied too; its id is returned, for its sessions to be ended.
   */
  async erase(user: User, id: string): Promise<string | null> {
    await this.authorizationService.authorize(ContactPolicy, 'erase', user);
    const before = await this.row(id);
    return this.db.transaction(async (tx) => {
      const erased = await tx
        .update(contacts)
        .set({
          name: 'Erased contact',
          email: null,
          phone: '',
          jobTitle: '',
          notes: '',
          companyId: null,
          userId: null,
          seesCompanyTickets: false,
          custom: {},
          active: false,
          noEmail: true,
          noPhone: true,
          erasedAt: new Date(),
        })
        .where(and(eq(contacts.id, id), inOrg(contacts.orgId), isNull(contacts.erasedAt)))
        .returning({ id: contacts.id });
      if (!erased.length) {
        await this.row(id);
        throw new ConflictException('This contact is erased already');
      }
      await tx.update(auditLog).set({ changes: null }).where(this.history(id));
      // What was written about them goes as well; that there was a call, and when, stays.
      await tx.update(activities).set({ title: 'Erased', notes: '', customerNote: '' }).where(eq(activities.contactId, id));
      // A quote or invoice stays for the accounts, made out to the company; who it was addressed to goes.
      await tx
        .update(salesDocuments)
        .set({ customer: sql`${salesDocuments.customer} || '{"attention": "", "email": ""}'::jsonb` })
        .where(eq(salesDocuments.contactId, id));
      // What rules told people about them holds their name.
      await tx.delete(notifications).where(eq(notifications.recordId, id));
      await this.audit(tx, id, user.id, 'erased', {});
      const owner = before.userId ? eq(users.id, before.userId) : before.email ? eq(users.email, before.email) : null;
      if (!owner) return null;
      const [account] = await tx
        .update(users)
        .set({ name: 'Erased contact', email: sql`'erased-' || ${users.id} || '@example.invalid'`, passwordHash: null, active: false, custom: {} })
        .where(and(owner, inOrg(users.orgId), sql`'customer' = any(${users.roles})`))
        .returning({ id: users.id });
      return account?.id ?? null;
    });
  }

  /** Who has this address already, and the companies its domain belongs to. */
  async similar(user: User, query: SimilarContactsQuery) {
    await this.authorizationService.authorize(ContactPolicy, 'read', user);
    const domain = workDomain(normalizeEmail(query.email));
    const seesCompanies = await this.authorizationService.can(CompanyPolicy, 'read', user);
    const [same, at] = await Promise.all([
      this.db
        .select({ id: contacts.id, name: contacts.name, active: contacts.active, companyName: companies.name })
        .from(contacts)
        .leftJoin(companies, eq(companies.id, contacts.companyId))
        .where(and(this.byEmail(query.email), query.not ? ne(contacts.id, query.not) : undefined))
        .orderBy(asc(contacts.name))
        .limit(5),
      domain && seesCompanies
        ? this.db
            .select({ id: companies.id, number: companies.number, name: companies.name })
            .from(companies)
            .where(and(inOrg(companies.orgId), arrayContains(companies.domains, [domain])))
            .orderBy(asc(companies.name))
            .limit(5)
        : [],
    ]);
    return { contacts: same, companies: at };
  }

  /** The contacts with this address: imports find theirs by it. */
  withEmail(email: string) {
    return this.db.select().from(contacts).where(this.byEmail(email));
  }

  private byEmail(email: string) {
    return and(inOrg(contacts.orgId), eq(contacts.email, normalizeEmail(email)));
  }

  private history(id: string) {
    return and(inOrg(auditLog.orgId), eq(auditLog.entityType, 'contact'), eq(auditLog.entityId, id));
  }

  private async linked<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('Another contact is linked to that account');
      throw e;
    }
  }

  private async account(id: string) {
    const account = await this.db.query.users.findFirst({ where: and(eq(users.id, id), inOrg(users.orgId)), columns: { id: true, name: true, roles: true } });
    if (!account) throw new BadRequestException('No such account');
    // An outsider's account is tied to a contact by giving that contact portal access, and in no other way.
    if (isCustomer(account)) throw new BadRequestException(`${account.name} is a customer’s account. Give this contact portal access instead`);
    return account;
  }

  private async row(id: string) {
    const row = await this.db.query.contacts.findFirst({ where: and(eq(contacts.id, id), inOrg(contacts.orgId)) });
    if (!row) throw new NotFoundException('No such contact');
    return row;
  }

  private audit(tx: Pick<Db, 'insert'>, entityId: string, actorId: string, action: string, changes: Edits) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'contact', entityId, actorId, action, changes });
  }
}
