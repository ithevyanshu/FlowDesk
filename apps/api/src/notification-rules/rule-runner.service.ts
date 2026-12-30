import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, arrayOverlaps, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { groupMembers, notificationMatches, notificationRules, notifications, ruleRuns, users, type Role } from '../database/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { withOrg } from '../tenancy/tenant.js';
import { isCustomer, usesDesk } from '../users/user.js';
import { RuleActor } from './rule-actions.service.js';
import { RuleRecords, type Reader, type RuleRecord } from './rule-records.service.js';
import { fillWords, readable, RULE_TABLE_INFO } from './rule-tables.js';

export type Rule = typeof notificationRules.$inferSelect;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** More than this for one person in one check become a single notification that lists them. */
const ONE_BY_ONE = 5;
const LISTED = 20;
const KEEP_DAYS = 90;
/** The rest wait for the next check, a minute later. */
const MOST_AT_ONCE = 1000;

/**
 * Checks the rules: which records started to meet each one's conditions since the last check, and
 * changes the records or tells people. Who was told, the notifications and their emails commit
 * together, so a crash midway neither loses one nor sends it twice.
 */
@Injectable()
export class RuleRunner {
  private readonly logger = new Logger(RuleRunner.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly records: RuleRecords,
    private readonly sender: NotificationsService,
    private readonly actor: RuleActor,
  ) {}

  /** Every workspace's rules. One that fails says why on its page, and doesn't hold up the others. */
  async run() {
    const rules = await this.db.select({ id: notificationRules.id, orgId: notificationRules.orgId }).from(notificationRules).where(eq(notificationRules.active, true));
    let [told, changed] = [0, 0];
    for (const { id, orgId } of rules) {
      const did = await withOrg(orgId, () => this.check(id));
      told += did.told;
      changed += did.changed;
    }
    await this.db.delete(notifications).where(lt(notifications.createdAt, sql`now() - make_interval(days => ${KEEP_DAYS})`));
    await this.db.delete(ruleRuns).where(lt(ruleRuns.createdAt, sql`now() - make_interval(days => ${KEEP_DAYS})`));
    return { rules: rules.length, told, changed };
  }

  /** One rule of the current workspace: first its changes, so whoever it assigns a record to can be told. */
  async check(id: string): Promise<{ told: number; changed: number }> {
    let changed = 0;
    try {
      const rule = await this.db.transaction((tx) => this.notice(tx, id));
      if (!rule) return { told: 0, changed };
      changed = await this.actor.run(rule);
      return { told: await this.db.transaction((tx) => this.tellDue(tx, id)), changed };
    } catch (e) {
      const known = e instanceof HttpException;
      const why = known ? e.message : 'The check failed. The system logs say why';
      if (!known) this.logger.error(`Notification rule ${id} failed`, e instanceof Error ? e.stack : String(e));
      await this.db.update(notificationRules).set({ lastError: why, updatedAt: sql`${notificationRules.updatedAt}` }).where(eq(notificationRules.id, id));
      return { told: 0, changed };
    }
  }

  /** Held while it's checked, so two workers, or someone saving it, wait their turn. */
  private async held(tx: Tx, id: string): Promise<Rule | undefined> {
    const [rule] = await tx
      .select()
      .from(notificationRules)
      .where(and(eq(notificationRules.id, id), eq(notificationRules.active, true)))
      .for('update', { skipLocked: true });
    return rule;
  }

  /** Notes which records meet the conditions now, and forgets those that stopped. */
  private async notice(tx: Tx, id: string) {
    const rule = await this.held(tx, id);
    if (!rule) return;
    const { table, id: recordId } = RULE_TABLE_INFO[rule.table];
    const meets = await this.records.matching(rule.table, rule.conditions);
    // What stopped meeting them can be told about again, if it ever does.
    await tx.execute(sql`delete from ${notificationMatches} where ${notificationMatches.ruleId} = ${rule.id} and not exists (select 1 from ${table} where ${recordId} = ${notificationMatches.recordId} and ${meets})`);
    const first = !rule.startedAt;
    // What met them when the rule started counts as told, unless the rule says otherwise.
    const seen = first && !rule.tellExisting ? sql`now()` : sql`null::timestamptz`;
    await tx.execute(
      sql`insert into ${notificationMatches} (rule_id, record_id, told_at, acted_at) select ${rule.id}::uuid, ${recordId}, ${seen}, ${seen} from ${table} where ${meets} on conflict do nothing`,
    );
    if (first) await tx.update(notificationRules).set({ startedAt: sql`now()`, updatedAt: sql`${notificationRules.updatedAt}` }).where(eq(notificationRules.id, rule.id));
    return rule;
  }

  private async tellDue(tx: Tx, id: string) {
    const rule = await this.held(tx, id);
    if (!rule) return 0;
    const due = await tx
      .select({ id: notificationMatches.recordId })
      .from(notificationMatches)
      .where(
        and(
          eq(notificationMatches.ruleId, rule.id),
          or(isNull(notificationMatches.toldAt), rule.repeatHours ? lt(notificationMatches.toldAt, sql`now() - make_interval(hours => ${rule.repeatHours})`) : undefined),
        ),
      )
      // A thousand that nobody can be told about must not keep the rest from their turn.
      .orderBy(sql`${notificationMatches.triedAt} asc nulls first`)
      .limit(MOST_AT_ONCE);
    const told = due.length
      ? await this.tell(
          tx,
          rule,
          due.map((r) => r.id),
        )
      : 0;
    await tx
      .update(notificationRules)
      .set({ ...(told && { lastSentAt: sql`now()` }), lastError: null, updatedAt: sql`${notificationRules.updatedAt}` })
      .where(eq(notificationRules.id, rule.id));
    return told;
  }

  private async tell(tx: Tx, rule: Rule, ids: string[]) {
    const info = RULE_TABLE_INFO[rule.table];
    const records = await this.records.load(rule.table, inArray(info.id, ids));
    let told = 0;
    // Someone may take on a record later: until then, one that names nobody stays to be told about.
    const done = new Set(rule.recipients.people.length ? [] : ids);
    for (const { person, theirs } of await this.audience(rule, records)) {
      for (const r of theirs) done.add(r.id);
      const rows = theirs.length > ONE_BY_ONE ? [this.several(rule, person, theirs)] : theirs.map((r) => this.one(rule, person, r));
      await this.send(tx, rule, person, rows);
      told += rows.length;
    }
    if (done.size)
      await tx
        .update(notificationMatches)
        .set({ toldAt: sql`now()` })
        .where(and(eq(notificationMatches.ruleId, rule.id), inArray(notificationMatches.recordId, [...done])));
    const nobody = ids.filter((i) => !done.has(i));
    if (nobody.length)
      await tx
        .update(notificationMatches)
        .set({ triedAt: sql`now()` })
        .where(and(eq(notificationMatches.ruleId, rule.id), inArray(notificationMatches.recordId, nobody)));
    return told;
  }

  /** Everyone to tell, each with the records that are theirs to hear of and that they can open. */
  private async audience(rule: Rule, records: RuleRecord[]) {
    const { people, userIds, groupIds, roles } = rule.recipients;
    const onRecord = (r: RuleRecord) => people.filter((p) => p !== 'group').map((p) => r.people[p]);
    const recordGroups = people.includes('group') ? records.map((r) => r.groupId).filter((g): g is string => !!g) : [];
    const groups = [...new Set([...groupIds, ...recordGroups])];
    const members = groups.length ? await this.db.select().from(groupMembers).where(inArray(groupMembers.groupId, groups)) : [];
    const membersOf = (group: string | null) => members.filter((m) => m.groupId === group).map((m) => m.userId);
    const everyRecord = [...userIds, ...groupIds.flatMap(membersOf)];
    const named = [...new Set([...everyRecord, ...records.flatMap(onRecord), ...recordGroups.flatMap(membersOf)].filter((id): id is string => !!id))];
    const found = await this.db
      .select({ id: users.id, orgId: users.orgId, roles: users.roles })
      .from(users)
      .where(and(eq(users.orgId, rule.orgId), eq(users.active, true), or(named.length ? inArray(users.id, named) : undefined, roles.length ? arrayOverlaps(users.roles, roles as Role[]) : undefined, sql`false`)));
    const out: { person: Reader; theirs: RuleRecord[] }[] = [];
    for (const person of found) {
      const everything = everyRecord.includes(person.id) || person.roles.some((r) => roles.includes(r));
      const meant = everything ? records : records.filter((r) => onRecord(r).includes(person.id) || (people.includes('group') && membersOf(r.groupId).includes(person.id)));
      if (!meant.length) continue;
      const open = await this.records.openTo(
        person,
        rule.table,
        meant.map((r) => r.id),
      );
      const theirs = meant.filter((r) => open.has(r.id));
      if (theirs.length) out.push({ person, theirs });
    }
    return out;
  }

  one(rule: Pick<Rule, 'table' | 'subject' | 'message'>, person: Reader, record: RuleRecord) {
    const words = Object.fromEntries(Object.entries(record.words).map(([k, v]) => [k, k === 'status' ? readable(v) : String(v ?? '')]));
    // How urgent the desk holds it isn't shown to customers anywhere else either.
    if (isCustomer(person)) delete words.priority;
    const { path } = RULE_TABLE_INFO[rule.table];
    // Someone without the desk has their tickets in the portal.
    const base = path === 'tickets' && !usesDesk(person) ? 'portal/tickets' : path;
    return { recordId: record.id as string | null, title: fillWords(rule.subject, words).trim(), body: fillWords(rule.message, words).trim(), url: `/${base}/${encodeURIComponent(record.ref)}` };
  }

  private several(rule: Rule, person: Reader, records: RuleRecord[]) {
    const { label, listPath, path } = RULE_TABLE_INFO[rule.table];
    const text = (r: RuleRecord) => [r.words.number, r.words.title].filter(Boolean).join(' ');
    // Erasing a contact deletes what was told about them, by record: a list of several must not hold their names.
    const lines = rule.table === 'contacts' ? [] : [...records.slice(0, LISTED).map(text), ...(records.length > LISTED ? [`And ${records.length - LISTED} more.`] : [])];
    const url = path === 'tickets' && !usesDesk(person) ? '/portal/tickets' : `${listPath}${rule.conditions ? `?filter=${encodeURIComponent(rule.conditions)}` : ''}`;
    return { recordId: null, title: `${isCustomer(person) ? 'News about' : `${rule.name}:`} ${records.length} ${label}`, body: lines.join('\n'), url };
  }

  async send(tx: Tx, rule: Pick<Rule, 'id' | 'orgId' | 'byEmail' | 'inApp'>, person: Reader, rows: { recordId: string | null; title: string; body: string; url: string }[]) {
    // Customers have no bell.
    const inApp = rule.inApp && !isCustomer(person);
    const { byEmail } = rule;
    if (!inApp && !byEmail) return;
    const made = await tx
      .insert(notifications)
      .values(rows.map((r) => ({ ...r, orgId: rule.orgId, userId: person.id, ruleId: rule.id, byEmail, inApp })))
      .returning({ id: notifications.id });
    if (byEmail) await this.sender.notify(tx, ...made.map((n) => ({ type: 'rule' as const, notificationId: n.id, userId: person.id })));
  }
}
