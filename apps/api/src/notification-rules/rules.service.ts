import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { ConfigRecorder } from '../config-sets/recorder.service.js';
import type { Db } from '../database/db.js';
import { auditLog, groupMembers, groups, notificationMatches, notificationRules, notifications, restMethods, RULE_TABLES, ruleRuns, users, type RuleActions, type RuleRecipients, type RuleTable } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { AccessService } from '../access/access.service.js';
import { isCustomer, isStaff, type User } from '../users/user.js';
import { wordsIn } from '../rest-requests/build.js';
import { RuleRecords } from './rule-records.service.js';
import { RuleRunner } from './rule-runner.service.js';
import { FieldsService } from '../fields/fields.service.js';
import { peopleOf, RULE_TABLE_INFO, statusesOf, wordsOf } from './rule-tables.js';
import { TOLD_ROLES, type PreviewDto, type RuleDto } from './rules.schemas.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
const MOST = 50;
const KEYS = ['name', 'table', 'conditions', 'recipients', 'subject', 'message', 'byEmail', 'inApp', 'repeatHours', 'tellExisting', 'actions', 'active'] as const;

/** Everyone and every group a rule names, whether it tells them or gives them the record. */
const named = ({ recipients, actions }: { recipients: Pick<RuleRecipients, 'userIds' | 'groupIds'>; actions: RuleActions }) => ({
  userIds: [...new Set([...recipients.userIds, ...(actions.assigneeId ? [actions.assigneeId] : [])])],
  groupIds: [...new Set([...recipients.groupIds, ...[actions.groupId, actions.subtask?.groupId].filter((g): g is string => !!g)])],
});

/** The rules admins write: who hears of which records, and when. */
@Injectable()
export class RulesService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly records: RuleRecords,
    private readonly runner: RuleRunner,
    private readonly recorder: ConfigRecorder,
    private readonly fields: FieldsService,
    private readonly access: AccessService,
  ) {}

  list() {
    return this.db.select().from(notificationRules).where(inOrg(notificationRules.orgId)).orderBy(asc(notificationRules.name));
  }

  options() {
    return { tables: RULE_TABLES.map((key) => ({ key, people: peopleOf(key), words: wordsOf(key), acts: RULE_TABLE_INFO[key].acts, statuses: statusesOf(key) })), roles: TOLD_ROLES };
  }

  /** The rule, the people and groups it names, and what it told lately. */
  async get(id: string) {
    const rule = await this.row(this.db, id);
    const { userIds, groupIds } = named(rule);
    const [people, chosen, sent, runs] = await Promise.all([
      userIds.length
        ? this.db
            .select({ id: users.id, name: users.name, email: users.email, active: users.active })
            .from(users)
            .where(and(inOrg(users.orgId), inArray(users.id, userIds)))
        : [],
      groupIds.length
        ? this.db
            .select({ id: groups.id, name: groups.name })
            .from(groups)
            .where(and(inOrg(groups.orgId), inArray(groups.id, groupIds)))
        : [],
      this.db
        .select({ id: notifications.id, title: notifications.title, to: users.name, byEmail: notifications.byEmail, inApp: notifications.inApp, createdAt: notifications.createdAt })
        .from(notifications)
        .innerJoin(users, eq(users.id, notifications.userId))
        .where(and(inOrg(notifications.orgId), eq(notifications.ruleId, id)))
        .orderBy(desc(notifications.createdAt))
        .limit(20),
      this.db
        .select({ id: ruleRuns.id, record: ruleRuns.record, result: ruleRuns.result, ok: ruleRuns.ok, createdAt: ruleRuns.createdAt })
        .from(ruleRuns)
        .where(and(inOrg(ruleRuns.orgId), eq(ruleRuns.ruleId, id)))
        .orderBy(desc(ruleRuns.createdAt))
        .limit(20),
    ]);
    return { ...rule, users: people, groups: chosen, sent, runs };
  }

  /** How many records meet some conditions now, and the first few. */
  async preview({ table, conditions }: PreviewDto) {
    const where = await this.records.matching(table, conditions);
    const [total, examples] = await Promise.all([this.records.count(table, where), this.records.load(table, where, 5)]);
    return { total, examples: examples.map((r) => ({ id: r.id, text: [r.words.number, r.words.title].filter(Boolean).join(' ') })) };
  }

  async create(actorId: string, input: RuleDto) {
    const id = await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const [{ n }] = await tx.select({ n: count() }).from(notificationRules).where(inOrg(notificationRules.orgId));
      if (n >= MOST) throw new ConflictException(`There can be ${MOST} rules. Delete one first`);
      await this.checkName(tx, input.name);
      await this.checkRule(input);
      const [row] = await tx.insert(notificationRules).values({ ...input, orgId: orgId(), runAsId: actorId }).returning({ id: notificationRules.id });
      await this.recorder.record(actorId, 'notification_rules', row.id, tx);
      await this.audit(tx, row.id, actorId, 'created', { name: { from: null, to: input.name } });
      return row.id;
    });
    return this.get(id);
  }

  async update(actorId: string, id: string, input: Partial<RuleDto>) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const before = await this.row(tx, id, true);
      const after = { ...before, ...input };
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of KEYS) if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changes[key] = { from: before[key], to: after[key] };
      if (!Object.keys(changes).length) {
        // Saving it again puts the rule in this admin's name, for when the last one has left.
        if (after.active && before.runAsId !== actorId) await tx.update(notificationRules).set({ runAsId: actorId, lastError: null }).where(eq(notificationRules.id, id));
        return;
      }
      if (changes.name) await this.checkName(tx, after.name, id);
      // Switching off always works, even when what it names is gone.
      if (after.active) await this.checkRule(after);
      // Other records, or a rule that slept: what meets it now is its new starting point.
      const restart = !!(changes.table || changes.conditions || changes.active);
      if (restart) await tx.delete(notificationMatches).where(eq(notificationMatches.ruleId, id));
      // New actions are for records to come, not the ones it told people about long ago.
      else if (changes.actions) await tx.update(notificationMatches).set({ actedAt: sql`now()` }).where(eq(notificationMatches.ruleId, id));
      await tx
        .update(notificationRules)
        .set({ ...input, runAsId: actorId, ...(restart && { startedAt: null }), lastError: null })
        .where(eq(notificationRules.id, id));
      await this.recorder.record(actorId, 'notification_rules', id, tx);
      await this.audit(tx, id, actorId, 'updated', changes);
    });
    return this.get(id);
  }

  async remove(actorId: string, id: string) {
    await this.db.transaction(async (tx) => {
      const row = await this.row(tx, id, true);
      const snap = await this.recorder.before('notification_rules', id, tx);
      await tx.delete(notificationRules).where(eq(notificationRules.id, id));
      await this.recorder.recordDelete(actorId, 'notification_rules', id, snap, tx);
      await this.audit(tx, id, actorId, 'deleted', { name: { from: row.name, to: null } });
    });
  }

  /** Sends the admin trying it what the rule would say about one record: one that meets it, else any. */
  async test(user: User, id: string) {
    const rule = await this.row(this.db, id);
    const [match] = await this.records.load(rule.table, await this.records.matching(rule.table, rule.conditions), 1);
    const [record] = match ? [match] : await this.records.load(rule.table, await this.records.matching(rule.table, ''), 1);
    if (!record) throw new BadRequestException('There are no records of this kind yet to try it with');
    const said = this.runner.one(rule, user, record);
    await this.db.transaction((tx) => this.runner.send(tx, rule, user, [{ ...said, title: `Test: ${said.title}` }]));
    return { about: [record.words.number, record.words.title].filter(Boolean).join(' '), meets: !!match };
  }

  private async checkRule(rule: { table: RuleTable; conditions: string; recipients: Pick<RuleRecipients, 'userIds' | 'groupIds'>; actions: RuleActions }) {
    // Reading them refuses a condition that can't be used, saying which.
    await this.records.matching(rule.table, rule.conditions);
    // So does a field that has gone, or a value it can't take.
    if (rule.actions.fields.length) this.fields.check(rule.table, Object.fromEntries(rule.actions.fields.map((f) => [f.key, f.value])));
    const { request } = rule.actions;
    if (request) {
      const [method] = await this.db.select().from(restMethods).where(and(inOrg(restMethods.orgId), eq(restMethods.id, request.methodId)));
      if (!method) throw new BadRequestException('The REST request it sends isn’t here any more. Choose another, or none');
      const missing = wordsIn(method).find((w) => !Object.hasOwn(request.values, w));
      if (missing) throw new BadRequestException(`Say what goes in {{${missing}}} of the REST request`);
    }
    const { userIds, groupIds } = named(rule);
    const [{ n: people }] = userIds.length ? await this.db.select({ n: count() }).from(users).where(and(inOrg(users.orgId), eq(users.active, true), inArray(users.id, userIds))) : [{ n: 0 }];
    if (people !== new Set(userIds).size) throw new BadRequestException('Someone chosen isn’t here any more. Take them off the rule');
    if (rule.actions.assigneeId) await this.checkAssignee(rule.table, rule.actions.assigneeId, rule.actions.groupId);
    const [{ n: found }] = groupIds.length ? await this.db.select({ n: count() }).from(groups).where(and(inOrg(groups.orgId), inArray(groups.id, groupIds))) : [{ n: 0 }];
    if (found !== new Set(groupIds).size) throw new BadRequestException('A chosen group isn’t here any more. Take it off the rule');
  }

  /** Someone these records can be given to, or the rule would fail each time it ran. */
  private async checkAssignee(table: RuleTable, id: string, groupId: string | null) {
    const [person] = await this.db.select({ orgId: users.orgId, name: users.name, roles: users.roles }).from(users).where(and(inOrg(users.orgId), eq(users.id, id)));
    if (!person) return;
    const takes =
      table === 'incidents' || table === 'requests' || table === 'subtasks'
        ? isStaff(person)
        : table === 'problems' || table === 'changes'
          ? this.access.can(person, table, 'write')
          : !isCustomer(person);
    if (!takes) throw new BadRequestException(`${person.name} doesn’t work ${table}, so they can’t be assigned them. Choose someone who does`);
    if (!groupId || table === 'assets') return;
    const [member] = await this.db.select({ id: groupMembers.userId }).from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, id)));
    if (!member) throw new BadRequestException(`${person.name} isn’t in the group the rule assigns to. Add them to it, or choose someone who is`);
  }

  /** One change at a time in a workspace, so names and the limit hold. */
  private lock(tx: Tx) {
    return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`notification-rules:${orgId()}`}, 0))`);
  }

  private async row(tx: Pick<Db, 'select'>, id: string, hold = false) {
    const query = tx
      .select()
      .from(notificationRules)
      .where(and(inOrg(notificationRules.orgId), eq(notificationRules.id, id)));
    const [row] = await (hold ? query.for('update') : query);
    if (!row) throw new NotFoundException('No such rule');
    return row;
  }

  private async checkName(tx: Tx, name: string, not?: string) {
    const [same] = await tx
      .select({ id: notificationRules.id })
      .from(notificationRules)
      .where(and(inOrg(notificationRules.orgId), sql`lower(${notificationRules.name}) = lower(${name})`, not ? ne(notificationRules.id, not) : undefined));
    if (same) throw new ConflictException(`There’s a rule called ${name} already`);
  }

  private audit(tx: Tx, entityId: string, actorId: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'notification_rule', entityId, actorId, action, changes });
  }
}
