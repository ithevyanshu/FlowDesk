import { BadRequestException, ConflictException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, exists, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import {
  ACCESS_TABLES,
  aclRules,
  approvals,
  auditLog,
  contacts,
  CRM_TABLES,
  groupMembers,
  organisations,
  ROLES,
  ticketAffected,
  tickets,
  users,
  type AccessTable,
  type AclCondition,
  type AclOperation,
  type TicketType,
  type TwoStepRule,
} from '../database/schema.js';
import { asksTwoStep } from '../auth/two-step.js';
import { orgId } from '../tenancy/tenant.js';
import { hasRole, isCustomer, type User } from '../users/user.js';
import { CUSTOMER_CAN } from './customer-access.js';
import { ACL_FIELDS, CLOSED_FIELDS, DEFAULT_RULES, defaultRules, TABLE_CONDITIONS, type RuleSpec } from './access-defaults.js';
import { ConfigRecorder } from '../config-sets/recorder.service.js';

/** Roles nobody has who only asks for help: a contact with one of these is the workspace's own person. */
const WORK_HERE = ROLES.filter((r) => !['requester', 'approver', 'list_editor', 'customer'].includes(r));

export type AclRule = typeof aclRules.$inferSelect;
export type RuleInput = Omit<RuleSpec, 'locked'> & { active?: boolean };

/** As much of a person as a rule looks at, when no record comes into it. */
type Who = Pick<User, 'orgId' | 'roles'>;

/** What a rule's condition needs to know about a ticket. */
export interface TicketFacts {
  /** Needed for a customer: what they may read depends on their company as well. */
  id?: string;
  type: TicketType;
  requesterId: string;
  createdById: string;
  assigneeId: string | null;
  assignedGroupId: string | null;
  /** Everyone in the ticket's approval chain, at any step. */
  approverIds?: readonly string[];
  /** People it affects besides its requester: they may read what they could if they'd raised it. */
  affectedIds?: readonly string[];
}

export const tableFor = (type: TicketType): 'incidents' | 'requests' => (type === 'incident' ? 'incidents' : 'requests');

/**
 * Access control rules. Every workspace's are kept in memory and reloaded after each change, so
 * policies can ask on every request without a query; each person only ever meets their own
 * workspace's. One API instance (the pilot), so the copy stays current.
 *
 * A record operation is allowed when an active rule for its table and operation (with no field)
 * names one of the user's roles, or no roles, and its condition holds for the record. A field is
 * narrowed only when it has rules of its own: then one of those must let the user in too. Fields
 * that would give something away without a rule (CLOSED_FIELDS) are then for admins only.
 */
@Injectable()
export class AccessService implements OnModuleInit {
  private rules: AclRule[] = [];
  /** The workspaces with the CRM on. */
  private crm = new Set<string>();
  /** The workspaces with employee records on. */
  private hr = new Set<string>();
  /** Who each workspace asks for a second step at sign-in. */
  private twoStep = new Map<string, TwoStepRule>();

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly recorder: ConfigRecorder,
  ) {}

  async onModuleInit() {
    await this.reload();
  }

  /** After a workspace was made, its CRM or employee records turned on or off, or rules changed: reads every workspace's again. */
  async reload() {
    const [rules, orgs] = await Promise.all([
      this.db.select().from(aclRules).orderBy(aclRules.table, aclRules.operation, aclRules.createdAt),
      this.db.select({ id: organisations.id, crm: organisations.crmEnabled, hr: organisations.hrEnabled, twoStep: organisations.twoStep }).from(organisations),
    ]);
    this.rules = rules;
    this.crm = new Set(orgs.filter((o) => o.crm).map((o) => o.id));
    this.hr = new Set(orgs.filter((o) => o.hr).map((o) => o.id));
    this.twoStep = new Map(orgs.map((o) => [o.id, o.twoStep]));
  }

  /** Whether this person's workspace asks them for a second step at sign-in. */
  asksTwoStep(user: User) {
    return asksTwoStep(this.twoStep.get(user.orgId), user);
  }

  // ---------------------------------------------------------------- checks

  /** Whether this workspace uses the table: the CRM's are off until an admin turns the CRM on. */
  inUse(table: AccessTable, org = orgId()) {
    return !CRM_TABLES.includes(table) || this.crm.has(org);
  }

  /** Whether this person is inside a workspace that keeps employee records. What they see of one is up to EmployeesService. */
  usesHr(user: User | null | undefined): user is User {
    return !!user && !isCustomer(user) && this.hr.has(user.orgId);
  }

  /** HR people open every employee record. Fixed here rather than in the rules, which admins write. */
  isHr(user: User | null | undefined) {
    return this.usesHr(user) && hasRole(user, 'hr');
  }

  /** Rules that apply to this person for a table and operation; field undefined means record rules. */
  private matching(user: Who | null | undefined, table: AccessTable, operation: AclOperation, field: string | null = null) {
    // Rules are for people here, one that names nobody ("everyone") included.
    if (!user || isCustomer(user) || !this.inUse(table, user.orgId)) return [];
    return this.rules.filter(
      (r) =>
        r.orgId === user.orgId &&
        r.active &&
        r.table === table &&
        r.operation === operation &&
        r.field === field &&
        (r.roles.length === 0 || r.roles.some((role) => user.roles.includes(role))),
    );
  }

  /**
   * Could this person do this to some record of the table? For tables without conditions that is
   * the answer; for tickets it says whether to show the list, the form or the button at all.
   */
  can(user: Who | null | undefined, table: AccessTable, operation: AclOperation) {
    if (isCustomer(user)) return !!CUSTOMER_CAN[table]?.includes(operation);
    return this.matching(user, table, operation).length > 0;
  }

  /** May this person do this to this ticket? */
  async canTicket(user: User | null | undefined, operation: AclOperation, ticket: TicketFacts) {
    if (!user) return false;
    if (isCustomer(user)) return this.canCustomer(user, operation, ticket);
    const rules = this.matching(user, tableFor(ticket.type), operation);
    if (operation === 'read' && ticket.affectedIds?.includes(user.id) && rules.some((r) => r.condition === 'requested_by_me')) return true;
    return this.holds(user, rules, ticket);
  }

  /** How much this rule set opens of the deals: every one, the person's own, or none. */
  dealScope(user: User | null | undefined, operation: AclOperation) {
    return this.ownScope(user, 'deals', operation);
  }

  /** The same for each table whose records belong to someone in sales. */
  ownScope(user: User | null | undefined, table: 'deals' | 'quotes' | 'invoices', operation: AclOperation): 'all' | 'own' | null {
    const rules = this.matching(user, table, operation);
    if (!rules.length) return null;
    return rules.some((r) => r.condition === 'all') ? 'all' : 'own';
  }

  /** May this person do this to this deal? */
  canDeal(user: User | null | undefined, operation: AclOperation, deal: { ownerId: string | null }) {
    const scope = this.dealScope(user, operation);
    return scope === 'all' || (scope === 'own' && deal.ownerId === user!.id);
  }

  /**
   * May this person read or change this field? Fields without rules of their own follow the
   * record, except the ones in CLOSED_FIELDS: without a rule those are for admins only. Give the ticket to check its conditions; without one, any rule that could apply counts.
   */
  async canField(user: User | null | undefined, table: AccessTable, operation: AclOperation, field: string, ticket?: TicketFacts) {
    // Without rules of its own a field follows the record, which would hand customers the desk's fields.
    if (!user || isCustomer(user)) return false;
    const hasRules = this.rules.some((r) => r.orgId === user.orgId && r.active && r.table === table && r.operation === operation && r.field === field);
    if (!hasRules) return !CLOSED_FIELDS[table]?.includes(field) || hasRole(user, 'admin');
    const rules = this.matching(user, table, operation, field);
    return ticket ? this.holds(user, rules, ticket) : rules.length > 0;
  }

  private async holds(user: User, rules: AclRule[], ticket: TicketFacts) {
    let groups: string[] | undefined;
    for (const rule of rules) {
      switch (rule.condition) {
        case 'all':
          return true;
        case 'requested_by_me':
          if (ticket.requesterId === user.id || ticket.createdById === user.id) return true;
          break;
        case 'assigned_to_me':
          if (ticket.assigneeId === user.id) return true;
          break;
        case 'awaiting_my_approval':
          if (ticket.approverIds?.includes(user.id)) return true;
          break;
        case 'my_groups':
          groups ??= await this.groupIdsOf(user.id);
          if (ticket.assignedGroupId && groups.includes(ticket.assignedGroupId)) return true;
          break;
      }
    }
    return false;
  }

  /**
   * The tickets this person may read, as a filter for a query on `tickets`: for each type, the
   * conditions of the read rules that apply to them. Null when they may read no tickets at all.
   */
  async ticketReadFilter(user: User, onlyType?: TicketType): Promise<SQL | null> {
    if (isCustomer(user)) return and(this.customerTickets(user), onlyType ? eq(tickets.type, onlyType) : undefined)!;
    const parts: SQL[] = [];
    let groups: string[] | undefined;
    for (const type of ['incident', 'service_request'] as const) {
      if (onlyType && type !== onlyType) continue;
      const rules = this.matching(user, tableFor(type), 'read');
      if (!rules.length) continue;
      const conditions = new Set(rules.map((r) => r.condition));
      if (conditions.has('all')) {
        parts.push(eq(tickets.type, type));
        continue;
      }
      const any: SQL[] = [];
      for (const condition of conditions) {
        if (condition === 'requested_by_me')
          any.push(
            or(
              eq(tickets.requesterId, user.id),
              eq(tickets.createdById, user.id),
              exists(
                this.db
                  .select({ one: sql`1` })
                  .from(ticketAffected)
                  .where(and(eq(ticketAffected.ticketId, tickets.id), eq(ticketAffected.userId, user.id))),
              ),
            )!,
          );
        if (condition === 'assigned_to_me') any.push(eq(tickets.assigneeId, user.id));
        if (condition === 'awaiting_my_approval')
          any.push(
            exists(
              this.db
                .select({ one: sql`1` })
                .from(approvals)
                .where(and(eq(approvals.ticketId, tickets.id), eq(approvals.approverId, user.id))),
            ),
          );
        if (condition === 'my_groups') {
          groups ??= await this.groupIdsOf(user.id);
          if (groups.length) any.push(inArray(tickets.assignedGroupId, groups));
        }
      }
      if (any.length) parts.push(and(eq(tickets.type, type), or(...any))!);
    }
    return parts.length ? and(eq(tickets.orgId, user.orgId), or(...parts))! : null;
  }

  /**
   * The tickets a customer may read: their own; one that affects them, while it's their company's; and,
   * when an admin lets them, every one someone at their company raised. What the desk raises about a
   * company isn't among those: it has the company on it, but nobody there asked for it.
   */
  private customerTickets(user: User): SQL {
    const theirs = (more?: SQL) =>
      exists(
        this.db
          .select({ one: sql`1` })
          .from(contacts)
          .where(and(eq(contacts.orgId, user.orgId), eq(contacts.userId, user.id), eq(contacts.active, true), eq(contacts.companyId, tickets.companyId), more)),
      );
    const affected = exists(
      this.db
        .select({ one: sql`1` })
        .from(ticketAffected)
        .where(and(eq(ticketAffected.ticketId, tickets.id), eq(ticketAffected.userId, user.id))),
    );
    return and(
      eq(tickets.orgId, user.orgId),
      or(
        eq(tickets.requesterId, user.id),
        eq(tickets.createdById, user.id),
        and(affected, theirs()),
        and(this.inUse('companies', user.orgId) ? theirs(eq(contacts.seesCompanyTickets, true)) : sql`false`, this.raisedAtCompany()),
      ),
    )!;
  }

  /** Whether a ticket was raised by one of its company's own people, as a condition on `tickets`. */
  private raisedAtCompany(): SQL {
    return sql`exists (select 1 from ${contacts} c join ${users} u on u.id = ${tickets.requesterId}
      where c.org_id = ${tickets.orgId} and c.company_id = ${tickets.companyId} and (c.user_id = u.id or c.email = u.email)
      and not (u.roles::text[] && array[${sql.raw(WORK_HERE.map((r) => `'${r}'`).join(', '))}]))`;
  }

  /** Their own tickets are theirs to reply on, close and reopen; the others are to read. */
  private async canCustomer(user: User, operation: AclOperation, ticket: TicketFacts) {
    if (ticket.requesterId === user.id || ticket.createdById === user.id) return true;
    if (operation !== 'read' || !ticket.id) return false;
    const [row] = await this.db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.id, ticket.id), this.customerTickets(user)));
    return !!row;
  }

  /**
   * Whether customers can see these tickets, and whether someone at the ticket's company raised it:
   * what the desk must know before it brings two conversations together.
   */
  async customersOn(ids: string[]) {
    const portalUser = sql`(select id from ${users} where 'customer' = any(${users.roles}::text[]))`;
    return this.db
      .select({
        id: tickets.id,
        companyId: tickets.companyId,
        requesterId: tickets.requesterId,
        fromCompany: sql<boolean>`${this.raisedAtCompany()}`,
        seen: sql<boolean>`(${tickets.requesterId} in ${portalUser}
          or exists (select 1 from ${ticketAffected} a where a.ticket_id = ${tickets.id} and a.user_id in ${portalUser})
          or (${this.raisedAtCompany()} and exists (select 1 from ${contacts} v where v.company_id = ${tickets.companyId} and v.sees_company_tickets)))`,
      })
      .from(tickets)
      .where(inArray(tickets.id, ids));
  }

  /** The company of the contact a customer's account belongs to. */
  async companyOfCustomer(userId: string) {
    const [contact] = await this.db
      .select({ companyId: contacts.companyId })
      .from(contacts)
      .where(and(eq(contacts.orgId, orgId()), eq(contacts.userId, userId)));
    return contact?.companyId ?? null;
  }

  /** Someone signed in, as the web app needs them. For a customer, also whether their company's tickets are shown. */
  async session(user: User) {
    const session = { ...user, access: this.summaryFor(user), hrEnabled: this.usesHr(user) };
    if (!isCustomer(user)) return session;
    const [contact] = await this.db
      .select({ companyTickets: contacts.seesCompanyTickets })
      .from(contacts)
      .where(and(eq(contacts.orgId, user.orgId), eq(contacts.userId, user.id)));
    return { ...session, companyTickets: !!contact?.companyTickets };
  }

  /** What this person can do with each table, for the web app to show and hide by. */
  summaryFor(user: User): Record<AccessTable, Record<AclOperation, boolean>> {
    return Object.fromEntries(
      ACCESS_TABLES.map((t) => [t, { read: this.can(user, t, 'read'), create: this.can(user, t, 'create'), write: this.can(user, t, 'write') }]),
    ) as Record<AccessTable, Record<AclOperation, boolean>>;
  }

  private async groupIdsOf(userId: string) {
    const rows = await this.db.select({ id: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, userId));
    return rows.map((r) => r.id);
  }

  // ---------------------------------------------------------------- managing rules

  /** This workspace's rules. */
  private ours() {
    const org = orgId();
    return this.rules.filter((r) => r.orgId === org);
  }

  list() {
    return { rules: this.ours().filter((r) => this.inUse(r.table)), fields: ACL_FIELDS, closed: CLOSED_FIELDS, conditions: TABLE_CONDITIONS, tables: ACCESS_TABLES.filter((t) => this.inUse(t)) };
  }

  get(id: string) {
    const rule = this.ours().find((r) => r.id === id);
    if (!rule) throw new NotFoundException();
    return rule;
  }

  async create(actorId: string, input: RuleInput) {
    const values = this.validate(input);
    const [rule] = await this.db.transaction(async (tx) => {
      const rows = await tx
        .insert(aclRules)
        .values({ ...values, orgId: orgId() })
        .returning();
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'acl_rule', entityId: rows[0].id, actorId, action: 'created', changes: describe(rows[0]) });
      await this.recorder.record(actorId, 'acl_rules', rows[0].id, tx);
      return rows;
    });
    await this.reload();
    return rule;
  }

  async update(actorId: string, id: string, input: Partial<RuleInput>) {
    const before = this.get(id);
    if (before.locked) throw new ConflictException('This rule is built in: it keeps admins in and the ticket forms working.');
    const values = this.validate({ ...before, field: before.field, ...input });
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of Object.keys(values) as (keyof typeof values)[]) {
      if (JSON.stringify(before[key]) !== JSON.stringify(values[key])) changes[key] = { from: before[key], to: values[key] };
    }
    if (!Object.keys(changes).length) return before;
    const [rule] = await this.db.transaction(async (tx) => {
      const rows = await tx
        .update(aclRules)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(aclRules.id, id), eq(aclRules.orgId, orgId())))
        .returning();
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'acl_rule', entityId: id, actorId, action: 'updated', changes });
      await this.recorder.record(actorId, 'acl_rules', id, tx);
      return rows;
    });
    await this.reload();
    return rule;
  }

  async remove(actorId: string, id: string) {
    const before = this.get(id);
    if (before.locked) throw new ConflictException('This rule is built in: it keeps admins in and the ticket forms working.');
    await this.db.transaction(async (tx) => {
      const snap = await this.recorder.before('acl_rules', id, tx);
      await tx.delete(aclRules).where(and(eq(aclRules.id, id), eq(aclRules.orgId, orgId())));
      await this.recorder.recordDelete(actorId, 'acl_rules', id, snap, tx);
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'acl_rule', entityId: id, actorId, action: 'deleted', changes: describe(before) });
    });
    await this.reload();
  }

  /** Puts back the rules FlowDesk starts with; rules added since are removed. */
  async reset(actorId: string) {
    await this.db.transaction(async (tx) => {
      const org = orgId();
      // Rules admins added are deleted; the built-in ones come back and are never recorded.
      const added = this.ours().filter((r) => !r.locked);
      const snaps = await Promise.all(added.map((r) => this.recorder.before('acl_rules', r.id, tx)));
      await tx.delete(aclRules).where(eq(aclRules.orgId, org));
      const fresh = await tx.insert(aclRules).values(defaultRules(org)).returning({ id: aclRules.id });
      for (const [i, r] of added.entries()) await this.recorder.recordDelete(actorId, 'acl_rules', r.id, snaps[i], tx);
      for (const r of fresh) await this.recorder.record(actorId, 'acl_rules', r.id, tx);
      await tx.insert(auditLog).values({
        orgId: org,
        entityType: 'acl_rule',
        entityId: '00000000-0000-0000-0000-000000000000',
        actorId,
        action: 'reset',
        changes: { rules: { from: this.ours().length, to: DEFAULT_RULES.length } },
      });
    });
    await this.reload();
    return this.list();
  }

  /** Conditions only apply to tickets and deals, and not to creating one (there is no record yet). */
  private validate(input: RuleInput) {
    const field = input.field || null;
    if (field) {
      const known = ACL_FIELDS[input.table]?.find((f) => f.field === field);
      if (!known) throw new BadRequestException(`No field "${field}" on ${input.table}`);
      if (!known.operations.includes(input.operation)) throw new BadRequestException(`"${known.label}" can't have a ${input.operation} rule`);
    }
    const condition: AclCondition = input.condition ?? 'all';
    if (condition !== 'all' && (input.operation === 'create' || !TABLE_CONDITIONS[input.table]?.includes(condition))) {
      throw new BadRequestException('Conditions apply to reading and changing tickets, deals, quotes or invoices only, each with their own');
    }
    return {
      table: input.table,
      operation: input.operation,
      field,
      roles: [...new Set(input.roles)],
      condition,
      description: input.description.trim(),
      active: input.active ?? true,
    };
  }
}

const describe = (r: AclRule) => ({
  rule: { from: null, to: `${r.table} ${r.operation}${r.field ? ` ${r.field}` : ''} for ${r.roles.join(', ') || 'everyone'} (${r.condition})` },
});
