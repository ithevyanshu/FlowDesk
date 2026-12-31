import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, isNull, sql } from 'drizzle-orm';
import { AssetsService } from '../assets/assets.service.js';
import { ChangesService } from '../changes/changes.service.js';
import { CompaniesService } from '../crm/companies.service.js';
import { ContactsService } from '../crm/contacts.service.js';
import { DealsService } from '../crm/deals.service.js';
import type { Db } from '../database/db.js';
import { type ASSET_STATUSES, auditLog, notificationMatches, restCalls, ruleRuns, type notificationRules, type RuleRequest, type RuleTable } from '../database/schema.js';
import { ProblemsService } from '../problems/problems.service.js';
import { SubtasksService } from '../subtasks/subtasks.service.js';
import { CommentsService } from '../tickets/comments.service.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { hasRole, type User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';
import { RuleRecords, type RuleRecord } from './rule-records.service.js';
import { doesSomething, fillWords, readable, RULE_TABLE_INFO } from './rule-tables.js';

const wordsFor = (words: RuleRecord['words']) => Object.fromEntries(Object.entries(words).map(([k, v]) => [k, k === 'status' ? readable(v) : String(v ?? '')]));

type Rule = typeof notificationRules.$inferSelect;
/** The rest wait for the next check, a minute later. */
const MOST_AT_ONCE = 100;
/** Two rules undoing each other's work would otherwise go on for ever. */
export const MOST_A_DAY = 5;
const ENTITY: Record<RuleTable, string> = {
  incidents: 'ticket',
  requests: 'ticket',
  subtasks: 'subtask',
  problems: 'problem',
  changes: 'change',
  assets: 'asset',
  companies: 'company',
  contacts: 'contact',
  deals: 'deal',
};

/**
 * Changes the records that started to meet a rule's conditions, as the admin who last saved it and
 * through the services people's own changes go through: their access, the checks, the emails and the
 * history are the same.
 */
@Injectable()
export class RuleActor {
  private readonly logger = new Logger(RuleActor.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly records: RuleRecords,
    private readonly users: UsersRepository,
    private readonly tickets: TicketsService,
    private readonly comments: CommentsService,
    private readonly subtasks: SubtasksService,
    private readonly problems: ProblemsService,
    private readonly changes: ChangesService,
    private readonly assets: AssetsService,
    private readonly companies: CompaniesService,
    private readonly contacts: ContactsService,
    private readonly deals: DealsService,
  ) {}

  /** Gives the number of records changed. Throws what stops the whole rule. */
  async run(rule: Rule): Promise<number> {
    if (!doesSomething(rule.actions)) return 0;
    const due = await this.db
      .select({ id: notificationMatches.recordId })
      .from(notificationMatches)
      .where(and(eq(notificationMatches.ruleId, rule.id), isNull(notificationMatches.actedAt)))
      .limit(MOST_AT_ONCE);
    if (!due.length) return 0;
    const user = rule.runAsId ? await this.users.findById(rule.runAsId) : null;
    if (!hasRole(user, 'admin')) throw new HttpException('It changes records as the admin who last saved it, and there’s none here now. Save it again to run it as you', 400);
    let changed = 0;
    for (const { id } of due) if (await this.one(rule, user!, id)) changed++;
    return changed;
  }

  private async one(rule: Rule, user: User, recordId: string) {
    // Taken before it's done: a crash midway leaves a change undone rather than done twice.
    const [mine] = await this.db
      .update(notificationMatches)
      .set({ actedAt: sql`now()` })
      .where(and(eq(notificationMatches.ruleId, rule.id), eq(notificationMatches.recordId, recordId), isNull(notificationMatches.actedAt)))
      .returning({ id: notificationMatches.recordId });
    if (!mine) return false;
    // It may have moved on while the ones before it were being changed.
    const [record] = await this.records.load(rule.table, and(await this.records.matching(rule.table, rule.conditions), eq(RULE_TABLE_INFO[rule.table].id, recordId))!, 1);
    if (!record) return false;
    const [{ n }] = await this.db
      .select({ n: count() })
      .from(ruleRuns)
      .where(and(eq(ruleRuns.ruleId, rule.id), eq(ruleRuns.recordId, recordId), sql`${ruleRuns.createdAt} > now() - interval '1 day'`));
    if (n > MOST_A_DAY) return false;
    const log = (result: string, ok: boolean) => this.db.insert(ruleRuns).values({ orgId: rule.orgId, ruleId: rule.id, recordId, record: String(record.words.number ?? 'A contact'), result: result.slice(0, 1000), ok });
    if (n === MOST_A_DAY) {
      await log(`Left alone: the rule changed it ${MOST_A_DAY} times within a day. Another rule, or someone, may be changing it back`, false);
      return false;
    }
    await this.db.insert(auditLog).values({ orgId: rule.orgId, entityType: ENTITY[rule.table], entityId: recordId, actorId: null, action: 'rule_ran', changes: { rule: { from: null, to: rule.name } } });
    const done: string[] = [];
    try {
      await this.perform(rule, user, record, done);
      if (rule.actions.request) {
        await this.request(rule, rule.actions.request, user, record);
        done.push('REST request put in line');
      }
      await log(done.join(', '), true);
      return true;
    } catch (e) {
      if (!(e instanceof HttpException)) this.logger.error(`Rule ${rule.id} couldn't change ${rule.table} ${recordId}`, e instanceof Error ? e.stack : String(e));
      const why = e instanceof HttpException ? e.message : 'Something went wrong. The system logs say what';
      await log(`${done.length ? `${done.join(', ')}. Then it stopped: ` : ''}${why}`, false);
      return done.length > 0;
    }
  }

  /** Sent apart, within seconds: another system that's slow to answer mustn't hold up the rules. */
  private async request(rule: Rule, { methodId, values, note }: RuleRequest, user: User, { ref, words }: RuleRecord) {
    const theirs = wordsFor(words);
    await this.db.insert(restCalls).values({
      orgId: rule.orgId,
      methodId,
      ruleId: rule.id,
      userId: user.id,
      record: String(words.number ?? ''),
      values: Object.fromEntries(Object.entries(values).map(([word, text]) => [word, fillWords(text, theirs)])),
      note: note && (rule.table === 'incidents' || rule.table === 'requests') && !!ref,
    });
  }

  private async perform({ table, actions: a }: Rule, user: User, record: RuleRecord, done: string[]) {
    const { ref } = record;
    const words = wordsFor(record.words);
    const ticket = table === 'incidents' || table === 'requests';
    const custom = a.fields.length ? Object.fromEntries(a.fields.map((f) => [f.key, f.value])) : undefined;
    if (a.groupId || a.assigneeId || a.priority || custom || (table === 'assets' && a.status)) {
      const group = a.groupId ?? undefined;
      const person = a.assigneeId ?? undefined;
      const work = { ...(group && { assignedGroupId: group }), ...(person && { assigneeId: person }), ...(custom && { custom }) };
      const priority = a.priority ? { priority: a.priority } : {};
      const owned = { ...(person && { ownerId: person }), ...(custom && { custom }) };
      switch (table) {
        case 'incidents':
        case 'requests':
          await this.tickets.update(user, ref, { ...work, ...priority });
          break;
        case 'subtasks':
          await this.subtasks.update(user, ref, { ...work, ...priority });
          break;
        case 'problems':
          await this.problems.update(user, ref, { ...work, ...priority });
          break;
        case 'changes':
          await this.changes.update(user, ref, work);
          break;
        case 'assets':
          await this.assets.update(user, ref, { ...owned, ...(group && { supportGroupId: group }), ...(a.status && { status: a.status as (typeof ASSET_STATUSES)[number] }) });
          break;
        case 'companies':
          await this.companies.update(user, ref, owned);
          break;
        case 'contacts':
          await this.contacts.update(user, ref, { ...(custom && { custom }) });
          break;
        case 'deals':
          await this.deals.update(user, ref, owned);
      }
      if (group || person) done.push('Assigned');
      if (a.priority) done.push(`Priority ${a.priority}`);
      if (table === 'assets' && a.status) done.push(`Status ${readable(a.status)}`);
      if (custom) done.push(`${a.fields.length} ${a.fields.length === 1 ? 'field' : 'fields'} set`);
    }
    if (!ticket) return;
    if (a.note) {
      await this.comments.create(user, ref, { body: fillWords(a.note, words), internal: true }, []);
      done.push('Work note added');
    }
    if (a.subtask) {
      await this.subtasks.create(user, ref, { title: fillWords(a.subtask.title, words).slice(0, 200), description: '', assignedGroupId: a.subtask.groupId });
      done.push('Subtask added');
    }
    if (a.status) {
      await this.tickets.transition(user, ref, { to: a.status as 'resolved' | 'on_hold', note: a.statusNote });
      done.push(readable(a.status));
    }
  }
}

