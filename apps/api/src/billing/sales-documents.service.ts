import { isDeepStrictEqual } from 'node:util';
import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { Mailer } from '@nestjs/mail';
import { and, asc, count, desc, eq, getTableColumns, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AccessService } from '../access/access.service.js';
import { filterSql, type FilterFields } from '../conditions/conditions.js';
import { CustomersService } from '../crm/customers.service.js';
import { dayIn, daysBefore } from '../crm/days.js';
import { DealsService } from '../crm/deals.service.js';
import type { Db } from '../database/db.js';
import {
  auditLog,
  companies,
  contacts,
  deals,
  invoiceSeries,
  SALES_DOCUMENT_STATUSES,
  salesDocuments,
  salesPayments,
  users,
  type AclOperation,
  type CustomerDetails,
  type SalesDocumentKind,
  type SalesDocumentStatus,
} from '../database/schema.js';
import { nextNumber } from '../tenancy/numbers.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { sortOrder } from '../tickets/tickets.service.js';
import type { User } from '../users/user.js';
import { amountText, financialYear, price, taxKindOf, units } from './amounts.js';
import { BillingSettingsService, sellerOf } from './billing-settings.service.js';
import type { CreateDocumentDto, ListDocumentsQuery, PaymentDto, SendDto, UpdateDocumentDto } from './billing.schemas.js';
import { SalesDocumentMail } from './sales-document.mail.js';

type Row = typeof salesDocuments.$inferSelect;
type Changes = Record<string, { from: unknown; to: unknown }>;
type Tx = Pick<Db, 'insert' | 'update' | 'select' | 'delete'>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const TABLE = { quote: 'quotes', invoice: 'invoices' } as const;
/** The most a numeric(16, 2) holds. */
const MOST = 10n ** 16n;
/** What can still be late: a quote someone may answer, an invoice someone may pay. */
const WAITING: Record<SalesDocumentKind, SalesDocumentStatus> = { quote: 'sent', invoice: 'issued' };
/** Where a quote can go next. */
const QUOTE_MOVES: Partial<Record<SalesDocumentStatus, SalesDocumentStatus[]>> = {
  draft: ['sent'],
  sent: ['accepted', 'declined', 'draft'],
  accepted: ['draft'],
  declined: ['draft'],
};

const owner = alias(users, 'owner');
const BALANCE = sql<string>`(${salesDocuments.total} - ${salesDocuments.paid})::numeric(16, 2)::text`;
const COMPANY_NAME = sql`(select ${companies.name} from ${companies} where ${companies.id} = ${salesDocuments.companyId})`;
const SORTS = {
  number: salesDocuments.number,
  title: salesDocuments.title,
  status: salesDocuments.status,
  company: companies.name,
  total: salesDocuments.total,
  balance: sql`${salesDocuments.total} - ${salesDocuments.paid}`,
  issued: salesDocuments.issuedOn,
  due: salesDocuments.dueOn,
  owner: owner.name,
  created: salesDocuments.createdAt,
  updated: salesDocuments.updatedAt,
  sys_id: salesDocuments.id,
};
const FILTERS: FilterFields = {
  number: { kind: 'text', expr: salesDocuments.number },
  title: { kind: 'text', expr: salesDocuments.title },
  status: { kind: 'choice', expr: salesDocuments.status, choices: SALES_DOCUMENT_STATUSES },
  company: { kind: 'text', expr: COMPANY_NAME },
  total: { kind: 'number', expr: salesDocuments.total },
  balance: { kind: 'number', expr: sql`(${salesDocuments.total} - ${salesDocuments.paid})` },
  created: { kind: 'date', expr: salesDocuments.createdAt },
  updated: { kind: 'date', expr: salesDocuments.updatedAt },
  sys_id: { kind: 'text', expr: sql`${salesDocuments.id}::text` },
};
const longDay = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

/** Quotes and invoices: what the workspace offers its customers, and what it asks them to pay. */
@Injectable()
export class SalesDocumentsService {
  private readonly logger = new Logger(SalesDocumentsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly customers: CustomersService,
    private readonly dealsService: DealsService,
    private readonly settings: BillingSettingsService,
    private readonly mailer: Mailer,
  ) {}

  // ---------------------------------------------------------------- reading

  /** What a list shows, as a filter on `sales_documents`: never more than the read rules let this person see. Exports use it too. */
  async listWhere(user: User, kind: SalesDocumentKind, query: Partial<Omit<ListDocumentsQuery, 'page' | 'pageSize'>>) {
    const scope = this.access.ownScope(user, TABLE[kind], 'read');
    if (!scope) throw new ForbiddenException(`You can’t see ${TABLE[kind]}`);
    const filters: SQL[] = [inOrg(salesDocuments.orgId), eq(salesDocuments.kind, kind)];
    if (scope === 'own') filters.push(eq(salesDocuments.ownerId, user.id));
    if (query.status?.length) filters.push(inArray(salesDocuments.status, query.status));
    if (query.late !== undefined) {
      const late = and(eq(salesDocuments.status, WAITING[kind]), lt(salesDocuments.dueOn, dayIn(new Date())))!;
      filters.push(query.late ? late : sql`(${late}) is not true`);
    }
    if (query.owner) filters.push(eq(salesDocuments.ownerId, query.owner === 'me' ? user.id : query.owner));
    if (query.company) filters.push(eq(salesDocuments.companyId, (await this.customers.company(user, query.company)).id));
    if (query.deal) filters.push(eq(salesDocuments.dealId, (await this.dealsService.row(user, query.deal)).id));
    if (query.q) {
      const like = likeContains(query.q);
      filters.push(or(ilike(salesDocuments.number, like), ilike(salesDocuments.title, like), sql`${COMPANY_NAME} ilike ${like}`)!);
    }
    const condition = filterSql(query.filter, FILTERS);
    if (condition) filters.push(condition);
    return and(...filters)!;
  }

  async findAll(user: User, kind: SalesDocumentKind, query: Partial<ListDocumentsQuery> & { page: number; pageSize: number }) {
    const where = await this.listWhere(user, kind, query);
    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: salesDocuments.id,
          number: salesDocuments.number,
          title: salesDocuments.title,
          status: salesDocuments.status,
          company: { id: companies.id, number: companies.number, name: companies.name },
          total: salesDocuments.total,
          balance: BALANCE,
          currency: salesDocuments.currency,
          issuedOn: salesDocuments.issuedOn,
          dueOn: salesDocuments.dueOn,
          ownerName: owner.name,
          createdAt: salesDocuments.createdAt,
          updatedAt: salesDocuments.updatedAt,
        })
        .from(salesDocuments)
        .innerJoin(companies, eq(companies.id, salesDocuments.companyId))
        .leftJoin(owner, eq(owner.id, salesDocuments.ownerId))
        .where(where)
        .orderBy(...[sortOrder(SORTS, salesDocuments.id, query), desc(salesDocuments.createdAt), asc(salesDocuments.id)].filter((o) => !!o))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(salesDocuments).where(where),
    ]);
    return { items: rows.map((r) => ({ ...r, late: this.late(kind, r) })), total, page: query.page, pageSize: query.pageSize };
  }

  async findOne(user: User, kind: SalesDocumentKind, ref: string) {
    return this.show(user, (await this.row(user, kind, ref)).id);
  }

  async activity(user: User, kind: SalesDocumentKind, ref: string) {
    const { id } = await this.row(user, kind, ref);
    return this.db
      .select({ id: auditLog.id, action: auditLog.action, changes: auditLog.changes, createdAt: auditLog.createdAt, actor: { id: users.id, name: users.name } })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(and(inOrg(auditLog.orgId), eq(auditLog.entityType, kind), eq(auditLog.entityId, id)))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id));
  }

  // ---------------------------------------------------------------- writing

  /** A draft, with what's known filled in: from the customer's last quote or invoice, or their own record. */
  async create(user: User, kind: SalesDocumentKind, input: CreateDocumentDto) {
    this.allow(user, kind, 'create');
    const deal = input.deal ? await this.dealsService.row(user, input.deal) : null;
    const chosen = await this.customers.chosen(user, { company: input.company ?? deal!.companyId, contactId: input.contactId }, { companyId: null, contactId: null });
    const companyId = chosen.companyId!;
    if (deal && deal.companyId !== companyId) throw new BadRequestException('That deal is with another company');
    const contactId = input.contactId === undefined ? (deal?.contactId ?? null) : (chosen.contactId ?? null);
    const settings = await this.settings.current();
    const lines = deal?.value && Number(deal.value) > 0 ? [{ description: deal.title, code: '', quantity: '1', unit: '', price: deal.value, discount: '0', taxRate: '0' }] : [];
    const id = await this.add(user, kind, {
      title: input.title,
      companyId,
      contactId,
      dealId: deal?.id ?? null,
      ownerId: deal?.ownerId ?? user.id,
      customer: await this.customerDetails(companyId, contactId),
      lines,
      currency: settings.currency,
      dueOn: kind === 'quote' ? daysBefore(dayIn(new Date()), -settings.validDays) : null,
      terms: kind === 'quote' ? settings.quoteTerms : settings.invoiceTerms,
    });
    return this.show(user, id);
  }

  /** An invoice for what a customer accepted: a draft to check before it's issued. */
  async invoiceFrom(user: User, ref: string) {
    const quote = await this.row(user, 'quote', ref);
    this.allow(user, 'invoice', 'create');
    if (quote.status !== 'accepted') throw new ConflictException('Mark the quote as accepted first');
    const { invoiceTerms } = await this.settings.current();
    const { title, companyId, contactId, dealId, ownerId, customer, lines, currency } = quote;
    const id = await this.add(user, 'invoice', { title, companyId, contactId, dealId, ownerId, customer, lines, currency, quoteId: quote.id, terms: invoiceTerms });
    return this.show(user, id);
  }

  async update(user: User, kind: SalesDocumentKind, ref: string, input: UpdateDocumentDto) {
    const { id } = await this.row(user, kind, ref, 'write');
    await this.db.transaction(async (tx) => {
      const row = await this.locked(tx, id);
      if (row.status !== 'draft') throw new ConflictException(kind === 'quote' ? 'Open the quote again to change it' : 'An issued invoice can’t be changed. Cancel it, and make another.');
      const set: Partial<Row> = {};
      const changes: Changes = {};
      for (const key of ['title', 'dueOn', 'terms', 'customer', 'lines'] as const) {
        const value = input[key];
        if (value === undefined || isDeepStrictEqual(value, row[key])) continue;
        set[key] = value as never;
        // The history says that a customer's details changed, not what they are: those can be a person's.
        changes[key] = key === 'title' || key === 'dueOn' ? { from: row[key], to: value } : { from: null, to: 'changed' };
      }
      if (!Object.keys(changes).length) return;
      if (set.customer?.gstin && !set.customer.state) set.customer = { ...set.customer, state: set.customer.gstin.slice(0, 2) };
      Object.assign(set, await this.totals({ ...row, ...set }));
      if (set.total !== row.total) changes.total = { from: row.total, to: set.total };
      await tx.update(salesDocuments).set(set).where(eq(salesDocuments.id, id));
      await this.audit(tx, kind, id, user.id, 'updated', changes);
    });
    return this.show(user, id);
  }

  /** Where a quote stands. Opened again, it can be changed and sent once more under the same number. */
  async setStatus(user: User, ref: string, status: SalesDocumentStatus) {
    const { id } = await this.row(user, 'quote', ref, 'write');
    await this.db.transaction(async (tx) => {
      const row = await this.locked(tx, id);
      if (row.status === status) return;
      if (!QUOTE_MOVES[row.status]?.includes(status)) throw new ConflictException(`A quote that is ${row.status} can’t become ${status}`);
      if (status === 'sent') await this.finish(tx, row);
      else await tx.update(salesDocuments).set({ status, ...(status === 'draft' && { seller: null }) }).where(eq(salesDocuments.id, id));
      await this.audit(tx, 'quote', id, user.id, 'status_changed', { status: { from: row.status, to: status } });
    });
    return this.show(user, id);
  }

  /** Gives an invoice its number and today's date. From here its content can't change. */
  async issue(user: User, ref: string) {
    const { id } = await this.row(user, 'invoice', ref, 'write');
    await this.db.transaction(async (tx) => {
      const row = await this.locked(tx, id);
      if (row.status !== 'draft') throw new ConflictException('It’s been issued already');
      const number = await this.finish(tx, row);
      await this.audit(tx, 'invoice', id, user.id, 'issued', { number: { from: null, to: number } });
    });
    return this.show(user, id);
  }

  async cancel(user: User, kind: SalesDocumentKind, ref: string, reason: string) {
    const { id } = await this.row(user, kind, ref, 'write');
    await this.db.transaction(async (tx) => {
      const row = await this.locked(tx, id);
      if (row.status === 'cancelled') throw new ConflictException('It’s cancelled already');
      if (units(row.paid, 2) > 0n) throw new ConflictException('Money has been received for it. Remove the payments first.');
      await tx.update(salesDocuments).set({ status: 'cancelled', cancelReason: reason }).where(eq(salesDocuments.id, id));
      await this.audit(tx, kind, id, user.id, 'cancelled', { reason: { from: null, to: reason } });
    });
    return this.show(user, id);
  }

  async addPayment(user: User, ref: string, input: PaymentDto) {
    const { id } = await this.row(user, 'invoice', ref, 'write');
    if (input.paidOn > dayIn(new Date())) throw new BadRequestException('That day is still to come');
    await this.db.transaction(async (tx) => {
      const row = await this.locked(tx, id);
      if (row.status !== 'issued') throw new ConflictException(row.status === 'paid' ? 'It’s paid in full already' : 'Only an issued invoice can be paid');
      const paid = units(row.paid, 2) + units(input.amount, 2);
      const total = units(row.total, 2);
      if (paid > total) throw new BadRequestException(`Only ${amountText(total - units(row.paid, 2))} is still to pay`);
      await tx.insert(salesPayments).values({ ...input, orgId: orgId(), documentId: id, createdById: user.id });
      await tx.update(salesDocuments).set({ paid: amountText(paid), status: paid === total ? 'paid' : 'issued' }).where(eq(salesDocuments.id, id));
      await this.audit(tx, 'invoice', id, user.id, 'payment_added', { payment: { from: null, to: input.amount } });
    });
    return this.show(user, id);
  }

  /** For one recorded by mistake. */
  async removePayment(user: User, ref: string, paymentId: string) {
    const { id } = await this.row(user, 'invoice', ref, 'write');
    await this.db.transaction(async (tx) => {
      const row = await this.locked(tx, id);
      const [payment] = await tx
        .delete(salesPayments)
        .where(and(eq(salesPayments.id, paymentId), eq(salesPayments.documentId, id)))
        .returning({ amount: salesPayments.amount });
      if (!payment) throw new NotFoundException('No such payment');
      await tx
        .update(salesDocuments)
        .set({ paid: amountText(units(row.paid, 2) - units(payment.amount, 2)), status: 'issued' })
        .where(eq(salesDocuments.id, id));
      await this.audit(tx, 'invoice', id, user.id, 'payment_removed', { payment: { from: payment.amount, to: null } });
    });
    return this.show(user, id);
  }

  /** Emails it to the customer, straight away, so whoever sends it hears if it couldn't go. A draft quote counts as sent from then. */
  async send(user: User, kind: SalesDocumentKind, ref: string, input: SendDto) {
    const { id, contactId } = await this.row(user, kind, ref, 'write');
    if (contactId) {
      const [contact] = await this.db.select({ email: contacts.email, noEmail: contacts.noEmail }).from(contacts).where(eq(contacts.id, contactId));
      if (contact?.noEmail && contact.email === input.to.toLowerCase()) throw new BadRequestException('This contact asked not to be emailed');
    }
    // Sent before the transaction ends: if the email doesn't go, a draft quote is still a draft.
    await this.db.transaction(async (tx) => {
      const before = await this.locked(tx, id);
      if (before.status === 'cancelled') throw new ConflictException('It’s cancelled');
      if (before.status === 'draft') {
        if (kind === 'invoice') throw new ConflictException('Issue the invoice first');
        await this.finish(tx, before);
        await this.audit(tx, kind, id, user.id, 'status_changed', { status: { from: 'draft', to: 'sent' } });
      }
      // The address can be corrected on an issued invoice too: it isn't part of what's charged.
      const [row] = await tx
        .update(salesDocuments)
        .set({ customer: { ...before.customer, email: input.to }, emailedAt: new Date() })
        .where(eq(salesDocuments.id, id))
        .returning();
      await this.audit(tx, kind, id, user.id, 'emailed', {});
      await this.mail(user, row, input);
    });
    return this.show(user, id);
  }

  // ---------------------------------------------------------------- helpers

  private allow(user: User, kind: SalesDocumentKind, operation: AclOperation) {
    if (!this.access.can(user, TABLE[kind], operation)) throw new ForbiddenException(`You can’t ${operation === 'create' ? 'make' : 'change'} ${TABLE[kind]}`);
  }

  private may(user: User, kind: SalesDocumentKind, operation: AclOperation, row: Pick<Row, 'ownerId'>) {
    const scope = this.access.ownScope(user, TABLE[kind], operation);
    return scope === 'all' || (scope === 'own' && row.ownerId === user.id);
  }

  /** One this person may see; 404 for the others too, so nobody learns they exist. */
  private async row(user: User, kind: SalesDocumentKind, ref: string, operation: 'read' | 'write' = 'read') {
    const row = await this.db.query.salesDocuments.findFirst({
      where: and(inOrg(salesDocuments.orgId), eq(salesDocuments.kind, kind), UUID.test(ref) ? eq(salesDocuments.id, ref) : eq(salesDocuments.number, ref.toUpperCase())),
    });
    if (!row || !this.may(user, kind, 'read', row)) throw new NotFoundException(`No ${kind} ${ref}`);
    if (operation === 'write' && !this.may(user, kind, 'write', row)) throw new ForbiddenException(`You can’t change this ${kind}`);
    return row;
  }

  private async mail(user: User, row: Row, { to, message }: SendDto) {
    const seller = row.seller!;
    const balance = units(row.total, 2) - units(row.paid, 2);
    try {
      await this.mailer.send(SalesDocumentMail, {
        to: { address: to, name: row.customer.attention || row.customer.name },
        replyTo: seller.email || user.email,
        data: {
          kind: row.kind,
          number: row.number!,
          title: row.title,
          seller,
          customer: row.customer,
          message,
          priced: price(row.lines, taxKindOf(seller.gstin, row.customer.state), row.customer.state),
          currency: row.currency,
          due: row.dueOn && longDay.format(new Date(row.dueOn)),
          balance: amountText(balance),
          paid: balance === 0n,
          terms: row.terms,
        },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      // Without the address: system logs are read by admins.
      this.logger.error(`${row.number} could not be emailed: ${e instanceof Error ? e.message : 'unknown error'}`);
      throw new BadGatewayException('The email couldn’t be sent. Check the address, then try again.');
    }
  }

  /** Held until the transaction ends, so two people can't issue or pay it at once. */
  private async locked(tx: Tx, id: string) {
    const [row] = await tx.select().from(salesDocuments).where(eq(salesDocuments.id, id)).for('update');
    return row;
  }

  private late(kind: SalesDocumentKind, row: Pick<Row, 'status' | 'dueOn'>) {
    return row.status === WAITING[kind] && !!row.dueOn && row.dueOn < dayIn(new Date());
  }

  private async show(user: User, id: string) {
    const [found] = await this.db
      .select({ doc: getTableColumns(salesDocuments), company: { id: companies.id, number: companies.number, name: companies.name }, contact: { id: contacts.id, name: contacts.name }, deal: { id: deals.id, number: deals.number, title: deals.title, ownerId: deals.ownerId }, owner: { id: owner.id, name: owner.name } })
      .from(salesDocuments)
      .innerJoin(companies, eq(companies.id, salesDocuments.companyId))
      .leftJoin(contacts, eq(contacts.id, salesDocuments.contactId))
      .leftJoin(deals, eq(deals.id, salesDocuments.dealId))
      .leftJoin(owner, eq(owner.id, salesDocuments.ownerId))
      .where(eq(salesDocuments.id, id));
    const { orgId: _o, companyId: _c, contactId: _t, dealId: _d, ownerId: _w, createdById: _b, quoteId, ...doc } = found.doc;
    const settings = await this.settings.current();
    const seller = doc.seller ?? sellerOf(settings);
    const taxKind = taxKindOf(seller.gstin, doc.customer.state);
    const { lines, taxes } = price(doc.lines, taxKind, doc.customer.state);
    const [payments, others] = await Promise.all([
      this.db
        .select({ id: salesPayments.id, amount: salesPayments.amount, paidOn: salesPayments.paidOn, method: salesPayments.method, reference: salesPayments.reference })
        .from(salesPayments)
        .where(eq(salesPayments.documentId, id))
        .orderBy(asc(salesPayments.paidOn), asc(salesPayments.createdAt)),
      this.db
        .select({ id: salesDocuments.id, kind: salesDocuments.kind, number: salesDocuments.number, title: salesDocuments.title, status: salesDocuments.status, ownerId: salesDocuments.ownerId })
        .from(salesDocuments)
        .where(quoteId ? eq(salesDocuments.id, quoteId) : eq(salesDocuments.quoteId, id))
        .orderBy(asc(salesDocuments.createdAt)),
    ]);
    const sees = this.customers.sees(user);
    const canEdit = this.may(user, doc.kind, 'write', found.doc);
    return {
      ...doc,
      seller,
      lines,
      taxes,
      taxKind,
      balance: amountText(units(doc.total, 2) - units(doc.paid, 2)),
      late: this.late(doc.kind, doc),
      company: sees.company ? found.company : null,
      contact: sees.contact ? found.contact : null,
      deal: found.deal && this.access.canDeal(user, 'read', found.deal) ? { id: found.deal.id, number: found.deal.number, title: found.deal.title } : null,
      owner: found.owner,
      payments,
      /** The invoices made from a quote, or the quote an invoice came from. */
      related: others.filter((o) => this.may(user, o.kind, 'read', o)).map(({ ownerId: _r, ...o }) => o),
      moves: canEdit && doc.kind === 'quote' ? (QUOTE_MOVES[doc.status] ?? []) : [],
      canEdit,
      canInvoice: doc.kind === 'quote' && doc.status === 'accepted' && this.access.can(user, 'invoices', 'create'),
    };
  }

  private async add(user: User, kind: SalesDocumentKind, values: Omit<typeof salesDocuments.$inferInsert, 'orgId' | 'kind' | 'createdById' | 'number'>) {
    const totals = await this.totals({ seller: null, customer: values.customer, lines: values.lines ?? [] });
    return this.db.transaction(async (tx) => {
      const number = kind === 'quote' ? `QUO${String(await nextNumber(tx, 'quote')).padStart(7, '0')}` : null;
      const [row] = await tx
        .insert(salesDocuments)
        .values({ ...values, ...totals, orgId: orgId(), kind, number, createdById: user.id })
        .returning({ id: salesDocuments.id });
      await this.audit(tx, kind, row.id, user.id, 'created', { title: { from: null, to: values.title } });
      return row.id;
    });
  }

  private async totals(row: Pick<Row, 'seller' | 'customer' | 'lines'>) {
    const seller = row.seller ?? (await this.settings.current());
    const { subtotal, tax, total } = price(row.lines, taxKindOf(seller.gstin, row.customer.state), row.customer.state);
    if (units(total, 2) >= MOST) throw new BadRequestException('That adds up to more than FlowDesk can hold');
    return { subtotal, tax, total };
  }

  /** Settles a draft: who it's from and what it adds up to stay as they are now. An invoice gets its number here. */
  private async finish(tx: Tx, row: Row) {
    if (!row.lines.length) throw new BadRequestException('Add what it’s for first');
    const settings = await this.settings.current();
    const seller = sellerOf(settings);
    if (row.kind === 'invoice' && !seller.address) throw new BadRequestException('An admin adds your address under Billing settings first');
    if (seller.gstin && !row.customer.state) throw new BadRequestException('Choose the customer’s state: it decides which GST applies');
    if (row.kind === 'invoice' && seller.gstin && !row.customer.address) throw new BadRequestException('Add the customer’s address: a tax invoice needs it');
    const totals = await this.totals({ ...row, seller });
    const today = dayIn(new Date());
    const number = row.number ?? (await this.nextInvoiceNumber(tx, settings.prefix, today));
    const nothingToPay = units(totals.total, 2) === 0n;
    const dueOn = row.kind === 'quote' ? row.dueOn : (row.dueOn ?? daysBefore(today, -settings.dueDays));
    if (dueOn && dueOn < today) throw new BadRequestException(row.kind === 'quote' ? 'The day it’s open until has passed' : 'The day it’s due has passed');
    await tx
      .update(salesDocuments)
      .set({ ...totals, seller, number, dueOn, issuedOn: today, status: row.kind === 'quote' ? 'sent' : nothingToPay ? 'paid' : 'issued' })
      .where(eq(salesDocuments.id, row.id));
    return number;
  }

  /** One series each financial year, without gaps: the row is held until the invoice is saved, and given back if it isn't. */
  private async nextInvoiceNumber(tx: Tx, prefix: string, day: string) {
    const series = `${prefix}-${financialYear(day)}`;
    const [{ last }] = await tx
      .insert(invoiceSeries)
      .values({ orgId: orgId(), series, last: 1 })
      .onConflictDoUpdate({ target: [invoiceSeries.orgId, invoiceSeries.series], set: { last: sql`${invoiceSeries.last} + 1` } })
      .returning({ last: invoiceSeries.last });
    return `${series}-${String(last).padStart(5, '0')}`;
  }

  private async customerDetails(companyId: string, contactId: string | null): Promise<CustomerDetails> {
    const [[company], [last], [contact]] = await Promise.all([
      this.db.select({ name: companies.name, address: companies.address }).from(companies).where(eq(companies.id, companyId)),
      this.db
        .select({ customer: salesDocuments.customer })
        .from(salesDocuments)
        .where(and(inOrg(salesDocuments.orgId), eq(salesDocuments.companyId, companyId)))
        .orderBy(desc(salesDocuments.updatedAt))
        .limit(1),
      contactId ? this.db.select({ name: contacts.name, email: contacts.email }).from(contacts).where(eq(contacts.id, contactId)) : [],
    ]);
    return {
      name: last?.customer.name || company.name,
      address: last?.customer.address || company.address,
      gstin: last?.customer.gstin ?? '',
      state: last?.customer.state ?? '',
      attention: contact?.name ?? '',
      email: contact?.email ?? '',
    };
  }

  private async audit(tx: Pick<Db, 'insert'>, entityType: SalesDocumentKind, entityId: string, actorId: string, action: string, changes: Changes) {
    await tx.insert(auditLog).values({ orgId: orgId(), entityType, entityId, actorId, action, changes });
  }
}
