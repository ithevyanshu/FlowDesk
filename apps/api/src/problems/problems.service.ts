import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AccessService } from '../access/access.service.js';
import { customFilterFields, filterSql, type FilterFields } from '../conditions/conditions.js';
import type { Db } from '../database/db.js';
import { auditLog, groups, kbArticles, PRIORITIES, PROBLEM_STATUSES, problems, tickets, users } from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { LIST_FIELDS, moreOf, sortsOf, without } from '../fields/list-fields.js';
import { KbService } from '../kb/kb.service.js';
import { AssignmentService } from '../routing/assignment.service.js';
import { RoutingService } from '../routing/routing.service.js';
import { ACTIVE_STATUSES } from '../sla/sla-flags.js';
import { nextNumber } from '../tenancy/numbers.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { sortOrder, TicketsService } from '../tickets/tickets.service.js';
import { hasRole, isStaff, type User } from '../users/user.js';
import { checkProblemTransition, OPEN_PROBLEM, problemTransitions } from './problem-workflow.js';
import { ProblemPolicy } from './problem.policy.js';
import type { CreateProblemDto, ListProblemsQuery, ProblemTransitionDto, UpdateProblemDto } from './problems.schemas.js';

type Row = typeof problems.$inferSelect;
type Changes = Record<string, { from: unknown; to: unknown }>;

export const formatProblemNumber = (n: number) => `PRB${String(n).padStart(7, '0')}`;
const PROBLEM_NUMBER = /^PRB\d{7,}$/i;
const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const assignee = alias(users, 'assignee');
const createdBy = alias(users, 'created_by');

/** How many incidents point at a problem, and how many of them are still open. */
const incidentCount = sql<number>`(select count(*)::int from ${tickets} where ${tickets.problemId} = ${problems.id})`;
const openIncidentCount = sql<number>`(select count(*)::int from ${tickets} where ${tickets.problemId} = ${problems.id} and ${inArray(tickets.status, [...ACTIVE_STATUSES])})`;

/** Columns a problem list sorts by, by the keys the web app's columns use. */
const PROBLEM_SORTS = {
  number: problems.number,
  title: problems.title,
  status: problems.status,
  priority: problems.priority,
  incidents: incidentCount,
  group: groups.name,
  assignee: assignee.name,
  opened: problems.createdAt,
  updated: problems.updatedAt,
  resolved: problems.resolvedAt,
  sys_id: problems.id,
};
/** Fields a problem list's condition filter offers, by the keys the web app's columns use. */
export const PROBLEM_FILTERS: FilterFields = {
  number: { kind: 'text', expr: problems.number },
  title: { kind: 'text', expr: problems.title },
  description: { kind: 'text', expr: problems.description },
  rootCause: { kind: 'text', expr: problems.rootCause },
  workaround: { kind: 'text', expr: problems.workaround },
  status: { kind: 'choice', expr: problems.status, choices: PROBLEM_STATUSES },
  priority: { kind: 'choice', expr: problems.priority, choices: PRIORITIES },
  group: { kind: 'text', expr: sql`(select ${groups.name} from ${groups} where ${groups.id} = ${problems.assignedGroupId})` },
  assignee: { kind: 'text', expr: sql`(select ${users.name} from ${users} where ${users.id} = ${problems.assigneeId})` },
  opened: { kind: 'date', expr: problems.createdAt },
  updated: { kind: 'date', expr: problems.updatedAt },
  resolved: { kind: 'date', expr: problems.resolvedAt },
};

/**
 * Problems: the cause behind one or more incidents. Each incident points at no more than one
 * problem. A known error keeps its workaround as a draft knowledge article; resolving a problem
 * can resolve its open incidents too.
 */
@Injectable()
export class ProblemsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
    private readonly assignment: AssignmentService,
    private readonly routing: RoutingService,
    private readonly tickets: TicketsService,
    private readonly kb: KbService,
  ) {}

  async create(user: User, input: CreateProblemDto) {
    await this.authorizationService.authorize(ProblemPolicy, 'create', user);
    const group = input.assignedGroupId ? await this.assignment.group(input.assignedGroupId) : null;
    const person = input.assigneeId ? await this.assignment.assignee(input.assigneeId, group, 'problems') : null;
    const custom = this.fields.prepare('problems', {
      values: { title: input.title, description: input.description, priority: input.priority, group: group?.id ?? null, assignee: person?.id ?? null },
      custom: input.custom,
      state: 'new',
      scope: 'create',
    });
    const incidents = await Promise.all(input.incidents.map((ref) => this.incident(user, ref)));

    const id = await this.db.transaction(async (tx) => {
      const n = await nextNumber(tx, 'problem');
      const [row] = await tx
        .insert(problems)
        .values({
          orgId: orgId(),
          number: formatProblemNumber(n),
          title: input.title,
          description: input.description,
          priority: input.priority,
          assignedGroupId: group?.id ?? null,
          assigneeId: person?.id ?? null,
          createdById: user.id,
          custom,
        })
        .returning();
      await this.audit(tx, row.id, user.id, 'created', {
        ...(group && { group: { from: null, to: group.name } }),
        ...(person && { assignee: { from: null, to: person.name } }),
      });
      for (const incident of incidents) await this.link(tx, user, incident, row);
      return row.id;
    });
    return this.findOne(user, id);
  }

  async findAll(user: User, query: ListProblemsQuery) {
    const where = await this.listWhere(user, query);
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: problems.id,
          number: problems.number,
          status: problems.status,
          priority: problems.priority,
          title: problems.title,
          custom: problems.custom,
          createdAt: problems.createdAt,
          updatedAt: problems.updatedAt,
          resolvedAt: problems.resolvedAt,
          more: moreOf(this.listed(user)),
          groupName: groups.name,
          assigneeName: assignee.name,
          incidentCount,
          openIncidentCount,
        })
        .from(problems)
        .leftJoin(groups, eq(groups.id, problems.assignedGroupId))
        .leftJoin(assignee, eq(assignee.id, problems.assigneeId))
        .where(where)
        .orderBy(...[sortOrder({ ...PROBLEM_SORTS, ...sortsOf(this.listed(user)) }, problems.custom, query), desc(problems.createdAt), desc(problems.number)].filter((o) => !!o))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(problems).where(where),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** The article's title is for people who write articles: it may be a draft. */
  private listed(user: User) {
    return this.access.can(user, 'knowledge', 'write') ? LIST_FIELDS.problems : without(LIST_FIELDS.problems, 'article');
  }

  /** The problems a list shows, as a filter on `problems`. Exports use it too. */
  async listWhere(user: User, query: Omit<ListProblemsQuery, 'page' | 'pageSize'>) {
    await this.authorizationService.authorize(ProblemPolicy, 'view', user);
    const filters: SQL[] = [inOrg(problems.orgId)];
    if (query.status?.length) filters.push(inArray(problems.status, query.status));
    if (query.priority?.length) filters.push(inArray(problems.priority, query.priority));
    if (query.state === 'open') filters.push(inArray(problems.status, [...OPEN_PROBLEM]));
    if (query.state === 'closed') filters.push(inArray(problems.status, ['resolved', 'closed']));
    if (query.assignee === 'none') filters.push(isNull(problems.assigneeId));
    else if (query.assignee) filters.push(eq(problems.assigneeId, query.assignee === 'me' ? user.id : query.assignee));
    if (query.group === 'mine') {
      const mine = await this.routing.groupIdsOf(user.id);
      filters.push(mine.length ? inArray(problems.assignedGroupId, mine) : sql`false`);
    } else if (query.group) filters.push(eq(problems.assignedGroupId, query.group));
    if (query.q) filters.push(or(ilike(problems.number, likeContains(query.q)), ilike(problems.title, likeContains(query.q)))!);
    const condition = filterSql(query.filter, { ...PROBLEM_FILTERS, ...this.listed(user), ...customFilterFields(this.fields.fields('problems'), problems.custom) });
    if (condition) filters.push(condition);
    return and(...filters)!;
  }

  /** By id or number (PRB0001001). 404 when missing or not visible. */
  async findOne(user: User, ref: string) {
    if (!(await this.authorizationService.can(ProblemPolicy, 'view', user))) throw new NotFoundException('Problem not found');
    const [row] = await this.db
      .select({
        problem: problems,
        group: { id: groups.id, name: groups.name },
        assignee: { id: assignee.id, name: assignee.name },
        createdBy: { id: createdBy.id, name: createdBy.name },
        article: { id: kbArticles.id, slug: kbArticles.slug, title: kbArticles.title, status: kbArticles.status },
      })
      .from(problems)
      .innerJoin(createdBy, eq(createdBy.id, problems.createdById))
      .leftJoin(groups, eq(groups.id, problems.assignedGroupId))
      .leftJoin(assignee, eq(assignee.id, problems.assigneeId))
      .leftJoin(kbArticles, eq(kbArticles.id, problems.articleId))
      .where(and(inOrg(problems.orgId), PROBLEM_NUMBER.test(ref) ? eq(problems.number, ref.toUpperCase()) : eq(problems.id, ref)));
    if (!row) throw new NotFoundException('Problem not found');
    const { problem, ...related } = row;
    const readable = (await this.access.ticketReadFilter(user, 'incident')) ?? sql`false`;
    const incidents = await this.db
      .select({ id: tickets.id, number: tickets.number, title: tickets.title, type: tickets.type, status: tickets.status, priority: tickets.priority })
      .from(tickets)
      .where(and(eq(tickets.problemId, problem.id), readable))
      .orderBy(desc(tickets.createdAt), desc(tickets.number));
    const canWrite = await this.authorizationService.can(ProblemPolicy, 'update', user);
    const { assignedGroupId: _g, assigneeId: _a, createdById: _c, articleId: _k, ...fields } = problem;
    return {
      ...fields,
      ...related,
      // A draft is for people who write articles.
      article: row.article && (row.article.status === 'published' || this.access.can(user, 'knowledge', 'write')) ? row.article : null,
      incidents,
      openIncidents: incidents.filter((t) => (ACTIVE_STATUSES as readonly string[]).includes(t.status)).length,
      allowedTransitions: canWrite ? problemTransitions(problem.status, !!problem.workaround.trim()) : [],
      /** Edits and incident links: until it's closed. */
      canEdit: canWrite && problem.status !== 'closed',
    };
  }

  async update(user: User, ref: string, input: UpdateProblemDto) {
    await this.authorizationService.authorize(ProblemPolicy, 'update', user);
    const before = await this.findOne(user, ref);
    const row = await this.row(before.id);
    if (row.status === 'closed') throw new BadRequestException('A closed problem can’t be changed');
    const set: Partial<Row> = {};
    const changes: Changes = {};
    for (const key of ['title', 'description', 'priority', 'rootCause', 'workaround'] as const) {
      if (input[key] !== undefined && input[key] !== row[key]) {
        set[key] = input[key] as never;
        changes[key] = { from: row[key], to: input[key] };
      }
    }
    if (set.workaround === '' && row.status === 'known_error')
      throw new BadRequestException('A known error keeps its workaround: move it back to Investigating if there is none');
    const assigned = await this.assignment.change(input, { group: before.group, assignee: before.assignee }, 'problems');
    Object.assign(set, assigned.set);
    Object.assign(changes, assigned.changes);
    const custom = this.fields.prepare('problems', {
      values: this.fields.valuesOf('problems', { ...row, ...set }),
      custom: input.custom,
      before: row.custom,
      state: row.status,
      scope: 'update',
    });
    Object.assign(changes, this.fields.describeChanges('problems', row.custom, custom));
    if (input.custom) set.custom = custom;
    if (!Object.keys(changes).length) return before;
    await this.db.transaction(async (tx) => {
      await this.save(tx, row, set);
      await this.audit(tx, row.id, user.id, 'updated', changes);
    });
    return this.findOne(user, row.id);
  }

  /**
   * Moves a problem along. Known error files the workaround as a draft article linked back to the
   * problem. Resolving can resolve its open incidents with the same note: the answer says which
   * were and which couldn't be.
   */
  async transition(user: User, ref: string, { to, note, resolveIncidents }: ProblemTransitionDto) {
    await this.authorizationService.authorize(ProblemPolicy, 'update', user);
    const before = await this.findOne(user, ref);
    const row = await this.row(before.id);
    const check = checkProblemTransition(row.status, to, note, !!row.workaround.trim());
    if (!check.ok) {
      if (check.reason === 'note_required')
        throw new BadRequestException({ workaround: 'Write the workaround first', resolution: 'Say how it was resolved', reason: 'A reason is required' }[check.requires!]);
      throw new BadRequestException(`A problem can’t move from ${row.status.replace('_', ' ')} to ${to.replace('_', ' ')}`);
    }
    const text = note?.trim() || null;
    const set: Partial<Row> = { status: to };
    if (to === 'known_error' && check.requires) set.workaround = text!;
    if (to === 'resolved') Object.assign(set, { resolutionNote: text, resolvedAt: new Date() });
    if (to === 'closed') set.closedAt = new Date();
    if (to === 'investigating') {
      if (row.status === 'resolved') Object.assign(set, { resolutionNote: null, resolvedAt: null });
      // Starting work takes it, for a member of its group.
      const mayTake = !row.assignedGroupId || (await this.routing.isMember(row.assignedGroupId, user.id));
      if (row.status === 'new' && !row.assigneeId && mayTake) set.assigneeId = user.id;
    }
    // The new status's field rules apply on the way in.
    this.fields.prepare('problems', { values: this.fields.valuesOf('problems', { ...row, ...set }), before: row.custom, state: to, scope: 'update' });

    await this.db.transaction(async (tx) => {
      await this.save(tx, row, set);
      if (set.assigneeId) await this.audit(tx, row.id, user.id, 'updated', { assignee: { from: null, to: user.name } });
      await this.audit(tx, row.id, user.id, 'status_changed', {
        status: { from: row.status, to },
        ...(text && check.requires && { [check.requires]: { from: null, to: text } }),
      });
    });
    if (to === 'known_error') await this.publishWorkaround(user, row.id);
    const incidentResults = to === 'resolved' && resolveIncidents ? await this.resolveIncidents(user, row, text!) : undefined;
    return { ...(await this.findOne(user, row.id)), incidentResults };
  }

  /** The workaround as a draft article, once per problem, when this person may write articles. */
  private async publishWorkaround(user: User, id: string) {
    const row = await this.row(id);
    if (row.articleId || !this.access.can(user, 'knowledge', 'create') || !this.access.can(user, 'knowledge', 'write')) return;
    const parts = [
      'This is a known error: we know about it and are working on a permanent fix. Until then, this gets you going again.',
      `## Workaround\n\n${row.workaround.trim()}`,
      ...(row.rootCause.trim() ? [`## Cause\n\n${row.rootCause.trim()}`] : []),
    ];
    const article = await this.kb.create(user, {
      title: `Known error: ${row.title}`.slice(0, 150).trim(),
      body: parts.join('\n\n').slice(0, 50_000),
      status: 'draft',
    });
    await this.db.transaction(async (tx) => {
      await tx.update(problems).set({ articleId: article.id }).where(eq(problems.id, row.id));
      await this.audit(tx, row.id, user.id, 'article_added', { article: { from: null, to: article.title } });
    });
  }

  private async resolveIncidents(user: User, problem: Row, note: string) {
    const open = await this.db
      .select({ id: tickets.id, number: tickets.number })
      .from(tickets)
      .where(and(inOrg(tickets.orgId), eq(tickets.problemId, problem.id), inArray(tickets.status, [...ACTIVE_STATUSES])))
      .orderBy(asc(tickets.number));
    const resolved: string[] = [];
    const left: { number: string; reason: string }[] = [];
    for (const ticket of open) {
      // Each incident on its own: one that can't be resolved yet doesn't hold up the others.
      try {
        await this.tickets.resolveWith(user, ticket.id, { note, because: problem.number });
        resolved.push(ticket.number);
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        left.push({ number: ticket.number, reason: e.message });
      }
    }
    return { resolved, left };
  }

  // ---------------------------------------------------------------- incidents

  /** Sets, changes or clears an incident's problem. Returns the incident. */
  async setProblem(user: User, incidentRef: string, problemRef: string | null) {
    const incident = await this.incident(user, incidentRef);
    if (!problemRef) {
      if (incident.problemId) await this.unlink(user, incident.problemId, incident.id);
      return this.tickets.findOne(user, incident.id);
    }
    const problem = await this.writable(user, problemRef);
    if (incident.problemId !== problem.id) await this.db.transaction((tx) => this.link(tx, user, incident, problem));
    return this.tickets.findOne(user, incident.id);
  }

  async unlink(user: User, problemRef: string, incidentRef: string) {
    const incident = await this.incident(user, incidentRef);
    const problem = await this.writable(user, problemRef);
    if (incident.problemId !== problem.id) throw new ConflictException(`${incident.number} isn’t linked to ${problem.number}`);
    await this.db.transaction(async (tx) => {
      await tx.update(tickets).set({ problemId: null }).where(eq(tickets.id, incident.id));
      await this.tickets.audit(tx, incident.id, user.id, 'problem_unlinked', { problem: { from: problem.number, to: null } });
      await this.audit(tx, problem.id, user.id, 'incident_unlinked', { incident: { from: incident.number, to: null } });
    });
  }

  private async link(tx: Pick<Db, 'insert' | 'update'>, user: User, incident: { id: string; number: string; problemId: string | null }, problem: Row) {
    const previous = incident.problemId ? await this.row(incident.problemId) : null;
    await tx.update(tickets).set({ problemId: problem.id }).where(eq(tickets.id, incident.id));
    await this.tickets.audit(tx, incident.id, user.id, 'problem_linked', { problem: { from: previous?.number ?? null, to: problem.number } });
    await this.audit(tx, problem.id, user.id, 'incident_linked', { incident: { from: null, to: incident.number } });
    if (previous) await this.audit(tx, previous.id, user.id, 'incident_unlinked', { incident: { from: incident.number, to: null } });
  }

  /** An incident this person may link: one they may change, or for a problem manager any they see (404 otherwise). */
  private async incident(user: User, ref: string) {
    const incident = await this.tickets.row((await this.tickets.findOne(user, ref)).id);
    if (incident.type !== 'incident') throw new BadRequestException('Only incidents are linked to a problem');
    if (!hasRole(user, 'problem_manager') && (!isStaff(user) || !(await this.access.canTicket(user, 'write', incident)))) throw new ForbiddenException(`You can’t change ${incident.number}`);
    return incident;
  }

  private async writable(user: User, ref: string) {
    const { id } = await this.findOne(user, ref);
    await this.authorizationService.authorize(ProblemPolicy, 'update', user);
    const row = await this.row(id);
    if (row.status === 'closed') throw new BadRequestException(`${row.number} is closed`);
    return row;
  }

  // ---------------------------------------------------------------- helpers

  /** The problem's history, oldest first. */
  async activity(user: User, ref: string) {
    const { id } = await this.findOne(user, ref);
    return this.db
      .select({ id: auditLog.id, action: auditLog.action, changes: auditLog.changes, createdAt: auditLog.createdAt, actor: { id: users.id, name: users.name } })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(and(inOrg(auditLog.orgId), eq(auditLog.entityType, 'problem'), eq(auditLog.entityId, id)))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id));
  }

  private async save(tx: Pick<Db, 'update'>, row: Row, set: Partial<Row>) {
    const updated = await tx
      .update(problems)
      .set(set)
      .where(and(eq(problems.id, row.id), eq(problems.status, row.status)))
      .returning({ id: problems.id });
    if (!updated.length) throw new ConflictException('The problem changed meanwhile; reload and try again');
  }

  private async row(id: string) {
    const row = await this.db.query.problems.findFirst({ where: and(eq(problems.id, id), inOrg(problems.orgId)) });
    if (!row) throw new NotFoundException('Problem not found');
    return row;
  }

  private audit(tx: Pick<Db, 'insert'>, entityId: string, actorId: string | null, action: string, changes?: Changes) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'problem', entityId, actorId, action, changes });
  }
}
