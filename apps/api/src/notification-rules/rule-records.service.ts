import { AuthorizationError } from '@nestjs/authorization';
import { BadRequestException, ForbiddenException, Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { AssetsService } from '../assets/assets.service.js';
import { ChangesService } from '../changes/changes.service.js';
import { CompaniesService } from '../crm/companies.service.js';
import { ContactsService } from '../crm/contacts.service.js';
import { DealsService } from '../crm/deals.service.js';
import type { Db } from '../database/db.js';
import { notificationRules, type RuleTable } from '../database/schema.js';
import { RuleMailSource } from '../notifications/rule.mail.js';
import { ProblemsService } from '../problems/problems.service.js';
import { SubtasksService } from '../subtasks/subtasks.service.js';
import { orgId, withOrg } from '../tenancy/tenant.js';
import { TicketsService } from '../tickets/tickets.service.js';
import type { User } from '../users/user.js';
import { RULE_TABLE_INFO } from './rule-tables.js';

export type Reader = Pick<User, 'id' | 'orgId' | 'roles'>;
export interface RuleRecord {
  id: string;
  ref: string;
  words: Record<string, unknown>;
  /** Who's on it, by key. */
  people: Record<string, string | null>;
  groupId: string | null;
}

/** The records rules watch, through the lists' own filters and access rules, so a rule matches what a list with its filter shows. */
@Injectable()
export class RuleRecords implements OnModuleInit {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly tickets: TicketsService,
    private readonly subtasks: SubtasksService,
    private readonly problems: ProblemsService,
    private readonly changes: ChangesService,
    private readonly assets: AssetsService,
    private readonly companies: CompaniesService,
    private readonly contacts: ContactsService,
    private readonly deals: DealsService,
    private readonly mail: RuleMailSource,
  ) {}

  onModuleInit() {
    this.mail.stillOpen = (person, told) => withOrg(person.orgId, () => this.stillOpen(person, told));
  }

  /** For several records at once, whether the person still has the table. A rule deleted meanwhile can't say, so no. */
  private async stillOpen(person: Reader, { ruleId, recordId }: { ruleId: string | null; recordId: string | null }) {
    const [rule] = ruleId ? await this.db.select({ table: notificationRules.table }).from(notificationRules).where(eq(notificationRules.id, ruleId)) : [];
    if (!rule) return false;
    if (recordId) return (await this.openTo(person, rule.table, [recordId])).has(recordId);
    return this.where(person, rule.table).then(
      () => true,
      () => false,
    );
  }

  /** Which records meet the conditions, as an admin of the workspace sees them. Throws what's wrong with the conditions. */
  async matching(table: RuleTable, conditions: string): Promise<SQL> {
    try {
      return await this.where({ id: '00000000-0000-0000-0000-000000000000', orgId: orgId(), roles: ['admin'] }, table, conditions || undefined);
    } catch (e) {
      if (e instanceof AuthorizationError || e instanceof ForbiddenException) throw new BadRequestException('These records are switched off for the workspace, or its access rules close them to admins');
      throw e;
    }
  }

  /** Those of the records this person can open. None when the table isn't theirs to read. */
  async openTo(reader: Reader, table: RuleTable, ids: string[]): Promise<Set<string>> {
    const { table: t, id } = RULE_TABLE_INFO[table];
    let where: SQL;
    try {
      where = await this.where(reader, table);
    } catch {
      return new Set();
    }
    const rows = await this.db
      .select({ id })
      .from(t)
      .where(and(where, inArray(id, ids)));
    return new Set(rows.map((r) => r.id as string));
  }

  async count(table: RuleTable, where: SQL) {
    const [{ n }] = await this.db.select({ n: count() }).from(RULE_TABLE_INFO[table].table).where(where);
    return n;
  }

  async load(table: RuleTable, where: SQL, limit?: number): Promise<RuleRecord[]> {
    const { table: t, id, ref, words, people, group } = RULE_TABLE_INFO[table];
    const query = this.db
      .select({
        id,
        ref: sql<string>`${ref}::text`,
        groupId: group ?? sql<null>`null`,
        words: { ...words },
        people: Object.fromEntries(Object.entries(people).map(([key, p]) => [key, sql<string | null>`${p.id}`])),
      })
      .from(t)
      .where(where)
      .orderBy(sql`${ref}`);
    return (await (limit ? query.limit(limit) : query)) as unknown as RuleRecord[];
  }

  private where(reader: Reader, table: RuleTable, filter?: string): Promise<SQL> {
    const user = reader as User;
    const query = { filter } as never;
    switch (table) {
      case 'incidents':
        return this.tickets.listWhere(user, { filter, type: 'incident' } as never);
      case 'requests':
        return this.tickets.listWhere(user, { filter, type: 'service_request' } as never);
      case 'subtasks':
        return this.subtasks.listWhere(user, query);
      case 'problems':
        return this.problems.listWhere(user, query);
      case 'changes':
        return this.changes.listWhere(user, query);
      case 'assets':
        return this.assets.listWhere(user, query);
      case 'companies':
        return this.companies.listWhere(user, query);
      case 'contacts':
        return this.contacts.listWhere(user, query);
      case 'deals':
        return this.deals.listWhere(user, query);
    }
  }
}
