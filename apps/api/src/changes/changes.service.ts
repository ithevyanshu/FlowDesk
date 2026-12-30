import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, gt, ilike, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AccessService } from '../access/access.service.js';
import { customFilterFields, filterSql, type FilterFields } from '../conditions/conditions.js';
import type { Db } from '../database/db.js';
import {
  approvals,
  auditLog,
  CHANGE_LEVELS,
  CHANGE_OUTCOMES,
  CHANGE_STATUSES,
  CHANGE_TYPES,
  changeProblems,
  changes,
  changeTemplates,
  changeTickets,
  groups,
  problems,
  tickets,
  users,
  type ChangeStatus,
} from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { LIST_FIELDS, moreOf, sortsOf } from '../fields/list-fields.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ProblemsService } from '../problems/problems.service.js';
import { AssignmentService } from '../routing/assignment.service.js';
import { RoutingService } from '../routing/routing.service.js';
import { nextNumber } from '../tenancy/numbers.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { ApprovalSteps } from '../tickets/approval-steps.js';
import { sortOrder, TicketsService } from '../tickets/tickets.service.js';
import type { User } from '../users/user.js';
import { ChangePolicy } from './change.policy.js';
import { ChangeSetupService } from './change-setup.service.js';
import { changeTransitions, cleanServices, CLOSED_CHANGE, missingForApproval, OCCUPIES, overlaps, PLANNING, sharedServices } from './change-workflow.js';
import { CHANGE_REF, type CalendarQuery, type ChangeTransitionDto, type CreateChangeDto, type ListChangesQuery, type UpdateChangeDto } from './changes.schemas.js';

type Row = typeof changes.$inferSelect;
type Edits = Record<string, { from: unknown; to: unknown }>;
type Tx = Pick<Db, 'insert' | 'update'>;

/** A ticket, change or problem something can be linked to. */
export interface LinkedRecord {
  kind: 'ticket' | 'change' | 'problem';
  id: string;
  number: string;
}

export const formatChangeNumber = (n: number) => `CHG${String(n).padStart(7, '0')}`;
const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const assignee = alias(users, 'assignee');
const createdBy = alias(users, 'created_by');

/** Columns a change list sorts by, by the keys the web app's columns use. */
const CHANGE_SORTS = {
  number: changes.number,
  title: changes.title,
  type: changes.type,
  status: changes.status,
  risk: changes.risk,
  impact: changes.impact,
  plannedStart: changes.plannedStart,
  plannedEnd: changes.plannedEnd,
  group: groups.name,
  assignee: assignee.name,
  opened: changes.createdAt,
  updated: changes.updatedAt,
  sys_id: changes.id,
};
/** Fields a change list's condition filter offers, by the keys the web app's columns use. */
export const CHANGE_FILTERS: FilterFields = {
  number: { kind: 'text', expr: changes.number },
  title: { kind: 'text', expr: changes.title },
  description: { kind: 'text', expr: changes.description },
  type: { kind: 'choice', expr: changes.type, choices: CHANGE_TYPES },
  status: { kind: 'choice', expr: changes.status, choices: CHANGE_STATUSES },
  risk: { kind: 'choice', expr: changes.risk, choices: CHANGE_LEVELS },
  impact: { kind: 'choice', expr: changes.impact, choices: CHANGE_LEVELS },
  outcome: { kind: 'choice', expr: changes.outcome, choices: CHANGE_OUTCOMES },
  services: { kind: 'text', expr: sql`array_to_string(${changes.services}, ', ')` },
  group: { kind: 'text', expr: sql`(select ${groups.name} from ${groups} where ${groups.id} = ${changes.assignedGroupId})` },
  assignee: { kind: 'text', expr: sql`(select ${users.name} from ${users} where ${users.id} = ${changes.assigneeId})` },
  plannedStart: { kind: 'date', expr: changes.plannedStart },
  plannedEnd: { kind: 'date', expr: changes.plannedEnd },
  opened: { kind: 'date', expr: changes.createdAt },
  updated: { kind: 'date', expr: changes.updatedAt },
};

/** The plan: what a board approves, so it's only edited before they're asked. */
const PLAN = ['title', 'description', 'risk', 'impact', 'implementationPlan', 'backoutPlan', 'testPlan', 'services', 'plannedStart', 'plannedEnd', 'overrideReason', 'type'] as const;
/** What a standard change takes from its template as it is. */
const FROM_TEMPLATE = ['risk', 'impact', 'implementationPlan', 'backoutPlan', 'testPlan'] as const;

/** Changes: planned work on live services, approved by a board and kept on a calendar. */
@Injectable()
export class ChangesService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
    private readonly assignment: AssignmentService,
    private readonly routing: RoutingService,
    private readonly setup: ChangeSetupService,
    private readonly steps: ApprovalSteps,
    private readonly tickets: TicketsService,
    private readonly problems: ProblemsService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(user: User, input: CreateChangeDto) {
    await this.authorizationService.authorize(ChangePolicy, 'create', user);
    if ((input.type === 'standard') !== !!input.templateId)
      throw new BadRequestException(input.templateId ? 'Only a standard change follows a template' : 'Choose the template a standard change follows');
    const template = input.templateId ? await this.setup.approvedTemplate(input.templateId) : null;
    const groupId = input.assignedGroupId === undefined ? (template?.assignedGroupId ?? null) : input.assignedGroupId;
    const group = groupId ? await this.assignment.group(groupId) : null;
    const person = input.assigneeId ? await this.assignment.assignee(input.assigneeId, group, 'changes') : null;
    const { custom: added, links, templateId: _t, type, ...given } = input;
    const values = {
      type,
      risk: 'low' as const,
      impact: 'low' as const,
      ...given,
      ...(template && {
        description: given.description || template.description,
        risk: template.risk,
        impact: template.impact,
        implementationPlan: template.implementationPlan,
        backoutPlan: template.backoutPlan,
        testPlan: template.testPlan,
      }),
      services: cleanServices(given.services?.length ? given.services : (template?.services ?? [])),
      overrideReason: given.overrideReason || null,
      assignedGroupId: group?.id ?? null,
      assigneeId: person?.id ?? null,
      templateId: template?.id ?? null,
    };
    this.checkWindow(values);
    const custom = this.fields.prepare('changes', { values: this.fields.valuesOf('changes', values), custom: added, state: 'new', scope: 'create' });
    const records = await Promise.all([...new Set(links.map((l) => l.toUpperCase()))].map((l) => this.writable(user, l)));

    const id = await this.db.transaction(async (tx) => {
      const n = await nextNumber(tx, 'change');
      const [row] = await tx
        .insert(changes)
        .values({ orgId: orgId(), number: formatChangeNumber(n), createdById: user.id, custom, ...values })
        .returning();
      await this.audit(tx, row.id, user.id, 'created', {
        ...(template && { template: { from: null, to: template.name } }),
        ...(group && { group: { from: null, to: group.name } }),
        ...(person && { assignee: { from: null, to: person.name } }),
      });
      for (const record of records) await this.addLink(tx, user, row, record);
      await this.notifyAssigned(tx, row.id, user.id, group?.id ?? null, person?.id ?? null);
      return row.id;
    });
    return this.findOne(user, id);
  }

  async findAll(user: User, query: ListChangesQuery) {
    const where = await this.listWhere(user, query);
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: changes.id,
          number: changes.number,
          type: changes.type,
          status: changes.status,
          risk: changes.risk,
          impact: changes.impact,
          title: changes.title,
          services: changes.services,
          plannedStart: changes.plannedStart,
          plannedEnd: changes.plannedEnd,
          custom: changes.custom,
          createdAt: changes.createdAt,
          updatedAt: changes.updatedAt,
          more: moreOf(LIST_FIELDS.changes),
          groupName: groups.name,
          assigneeName: assignee.name,
        })
        .from(changes)
        .leftJoin(groups, eq(groups.id, changes.assignedGroupId))
        .leftJoin(assignee, eq(assignee.id, changes.assigneeId))
        .where(where)
        .orderBy(...[sortOrder({ ...CHANGE_SORTS, ...sortsOf(LIST_FIELDS.changes) }, changes.custom, query), desc(changes.createdAt), desc(changes.number)].filter((o) => !!o))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(changes).where(where),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** The changes a list shows, as a filter on `changes`. Exports use it too. */
  async listWhere(user: User, query: Omit<ListChangesQuery, 'page' | 'pageSize'>) {
    await this.authorizationService.authorize(ChangePolicy, 'list', user);
    const filters: SQL[] = [inOrg(changes.orgId)];
    const closed = [...CLOSED_CHANGE];
    if (query.status?.length) filters.push(inArray(changes.status, query.status));
    if (query.state) filters.push(query.state === 'closed' ? inArray(changes.status, closed) : sql`not ${inArray(changes.status, closed)}`);
    if (query.type?.length) filters.push(inArray(changes.type, query.type));
    if (query.assignee === 'none') filters.push(isNull(changes.assigneeId));
    else if (query.assignee) filters.push(eq(changes.assigneeId, query.assignee === 'me' ? user.id : query.assignee));
    if (query.group === 'mine') {
      const mine = await this.routing.groupIdsOf(user.id);
      filters.push(mine.length ? inArray(changes.assignedGroupId, mine) : sql`false`);
    } else if (query.group) filters.push(eq(changes.assignedGroupId, query.group));
    if (query.q) filters.push(or(ilike(changes.number, likeContains(query.q)), ilike(changes.title, likeContains(query.q)))!);
    const condition = filterSql(query.filter, { ...CHANGE_FILTERS, ...LIST_FIELDS.changes, ...customFilterFields(this.fields.fields('changes'), changes.custom) });
    if (condition) filters.push(condition);
    return and(...filters)!;
  }

  /** By id or number (CHG0001001). 404 when missing or not visible. */
  async findOne(user: User, ref: string) {
    const [row] = await this.db
      .select({
        change: changes,
        group: { id: groups.id, name: groups.name },
        assignee: { id: assignee.id, name: assignee.name },
        createdBy: { id: createdBy.id, name: createdBy.name },
        template: { id: changeTemplates.id, name: changeTemplates.name },
        approverIds: sql<string[]>`array(select ${approvals.approverId} from ${approvals} where ${approvals.changeId} = ${changes.id})`,
      })
      .from(changes)
      .innerJoin(createdBy, eq(createdBy.id, changes.createdById))
      .leftJoin(groups, eq(groups.id, changes.assignedGroupId))
      .leftJoin(assignee, eq(assignee.id, changes.assigneeId))
      .leftJoin(changeTemplates, eq(changeTemplates.id, changes.templateId))
      .where(and(inOrg(changes.orgId), CHANGE_REF.test(ref) ? eq(changes.number, ref.toUpperCase()) : eq(changes.id, ref)));
    if (!row || !(await this.authorizationService.can(ChangePolicy, 'view', user, { approverIds: row.approverIds }))) throw new NotFoundException('Change not found');
    const { change, approverIds: _ids, ...related } = row;
    const canWrite = await this.authorizationService.can(ChangePolicy, 'update', user);
    const open = !CLOSED_CHANGE.includes(change.status);
    const [conflicts, blackouts, links] = await Promise.all([this.conflicts(change), this.blackouts(change), this.links(user, change.id)]);
    const { assignedGroupId: _g, assigneeId: _a, createdById: _c, templateId: _t, orgId: _o, ...fields } = change;
    return {
      ...fields,
      ...related,
      ...links,
      /** Other changes in the same window that touch one of the same services. */
      conflicts,
      /** Blackout windows its own window falls in. */
      blackouts,
      allowedTransitions: canWrite ? changeTransitions(change.type, change.status) : [],
      /** What still has to be filled in before it can go to its board or on the calendar. */
      missing: PLANNING.includes(change.status) ? missingForApproval(change) : [],
      canEdit: canWrite && open,
      canEditPlan: canWrite && PLANNING.includes(change.status),
      canLink: canWrite && open,
    };
  }

  async update(user: User, ref: string, input: UpdateChangeDto) {
    await this.authorizationService.authorize(ChangePolicy, 'update', user);
    const before = await this.findOne(user, ref);
    const row = await this.row(before.id);
    if (CLOSED_CHANGE.includes(row.status)) throw new BadRequestException(`A ${row.status} change can’t be changed`);
    const given: Partial<Row> = { ...input, ...(input.services && { services: cleanServices(input.services) }), ...(input.overrideReason !== undefined && { overrideReason: input.overrideReason || null }) };
    const set: Partial<Row> = {};
    const edits: Edits = {};
    for (const key of PLAN) {
      const value = given[key];
      if (value === undefined || JSON.stringify(value) === JSON.stringify(row[key])) continue;
      set[key] = value as never;
      edits[key] = { from: row[key], to: value };
    }
    if (Object.keys(set).length && !PLANNING.includes(row.status)) throw new BadRequestException('Its plan has been sent for approval. Take it back to Assess to change it.');
    // Leaving the standard path: its plan is its own from here on, and a board decides.
    if (set.type) set.templateId = null;
    const fixed = row.type === 'standard' && !set.type ? FROM_TEMPLATE.filter((k) => k in set) : [];
    if (fixed.length) throw new BadRequestException('A standard change follows its template’s plan. Make it a normal change to plan it differently.');
    this.checkWindow({ ...row, ...set });

    const assigned = await this.assignment.change(input, { group: before.group, assignee: before.assignee }, 'changes');
    Object.assign(set, assigned.set);
    Object.assign(edits, assigned.changes);
    const custom = this.fields.prepare('changes', {
      values: this.fields.valuesOf('changes', { ...row, ...set }),
      custom: input.custom,
      before: row.custom,
      state: row.status,
      scope: 'update',
    });
    Object.assign(edits, this.fields.describeChanges('changes', row.custom, custom));
    if (input.custom) set.custom = custom;
    if (!Object.keys(edits).length) return before;
    await this.db.transaction(async (tx) => {
      await this.save(tx, row, set);
      await this.audit(tx, row.id, user.id, 'updated', edits);
      if (set.assigneeId || set.assignedGroupId) await this.notifyAssigned(tx, row.id, user.id, set.assignedGroupId ?? null, set.assigneeId ?? null);
    });
    return this.findOne(user, row.id);
  }

  async transition(user: User, ref: string, { to, note, outcome }: ChangeTransitionDto) {
    await this.authorizationService.authorize(ChangePolicy, 'update', user);
    const { id } = await this.findOne(user, ref);
    const row = await this.row(id);
    const rule = changeTransitions(row.type, row.status).find((t) => t.to === to);
    if (!rule) {
      if (row.status === 'authorize' && to === 'scheduled') throw new BadRequestException('Its board schedules it by approving it');
      throw new BadRequestException(`A ${row.type} change can’t move from ${row.status} to ${to}`);
    }
    const text = note?.trim() || null;
    if (rule.requires && !text) throw new BadRequestException({ reason: 'A reason is required', result: 'Say what was done', review: 'Say what the review found' }[rule.requires]);
    if (to === 'closed' && !outcome) throw new BadRequestException('Say how it went: successful, with issues, or backed out');

    const now = new Date();
    const set: Partial<Row> = {};
    if (to === 'implement') set.startedAt = now;
    if (to === 'review') set.finishedAt = now;
    if (to === 'closed') Object.assign(set, { closedAt: now, outcome, closeNote: text });
    if (to === 'cancelled') Object.assign(set, { closedAt: now, closeNote: text });
    if (to === 'implement' && !row.assigneeId && (!row.assignedGroupId || (await this.routing.isMember(row.assignedGroupId, user.id)))) set.assigneeId = user.id;
    if (to !== 'cancelled') this.fields.prepare('changes', { values: this.fields.valuesOf('changes', { ...row, ...set }), before: row.custom, state: to, scope: 'update' });

    if (to === 'authorize' || to === 'scheduled') await this.readyToSchedule(row);
    const board = to === 'authorize' ? await this.setup.board(row.type, row.createdById) : null;
    if (board && !board.members.length) throw new ConflictException(`${board.name} has nobody who can approve this change: its active members, other than whoever raised it, decide`);

    await this.db.transaction(async (tx) => {
      await this.move(tx, row.id, row.status, to, user.id, set, text && { [rule.requires ?? 'note']: { from: null, to: text } });
      if (set.assigneeId) await this.audit(tx, row.id, user.id, 'updated', { assignee: { from: null, to: user.name } });
      // Taken back or cancelled: nobody on the board needs to decide any more.
      if (row.status === 'authorize') await this.steps.skipPending(tx, { changeId: row.id });
      if (to !== 'authorize') return;
      if (!board) {
        await this.audit(tx, row.id, null, 'auto_approved');
        await this.move(tx, row.id, 'authorize', 'scheduled', null);
        return;
      }
      const [{ last }] = await tx.select({ last: sql<number>`coalesce(max(${approvals.step}), 0)::int` }).from(approvals).where(eq(approvals.changeId, row.id));
      await tx.insert(approvals).values(board.members.map((m) => ({ changeId: row.id, approverId: m.id, step: last + 1 })));
      await this.audit(tx, row.id, user.id, 'approval_requested', { board: { from: null, to: board.name }, approvers: { from: null, to: board.members.map((m) => m.name) } });
      await this.notifications.notify(tx, ...board.members.map((m) => ({ type: 'change_approval_needed' as const, changeId: row.id, approverId: m.id })));
    });
    return this.findOne(user, row.id);
  }

  /** Puts a change in a status, if it's still in the one it was checked in. */
  async move(tx: Tx, id: string, from: ChangeStatus, to: ChangeStatus, actorId: string | null, set: Partial<Row> = {}, why?: Edits | null | '') {
    const updated = await tx
      .update(changes)
      .set({ ...set, status: to })
      .where(and(eq(changes.id, id), eq(changes.status, from)))
      .returning({ id: changes.id });
    if (!updated.length) throw new ConflictException('The change moved on meanwhile; reload and try again');
    await this.audit(tx, id, actorId, 'status_changed', { status: { from, to }, ...(set.outcome && { outcome: { from: null, to: set.outcome } }), ...(why || undefined) });
  }

  // ---------------------------------------------------------------- the calendar

  async calendar(user: User, { from, to }: CalendarQuery) {
    await this.authorizationService.authorize(ChangePolicy, 'list', user);
    const [rows, blackouts] = await Promise.all([
      this.db
        .select({
          id: changes.id,
          number: changes.number,
          title: changes.title,
          type: changes.type,
          status: changes.status,
          risk: changes.risk,
          services: changes.services,
          plannedStart: changes.plannedStart,
          plannedEnd: changes.plannedEnd,
          groupName: groups.name,
        })
        .from(changes)
        .leftJoin(groups, eq(groups.id, changes.assignedGroupId))
        .where(and(inOrg(changes.orgId), ne(changes.status, 'cancelled'), lt(changes.plannedStart, to), gt(changes.plannedEnd, from)))
        .orderBy(asc(changes.plannedStart), asc(changes.number))
        .limit(1000),
      this.setup.blackoutsDuring({ start: from, end: to }),
    ]);
    const windows = rows.map((r) => ({ ...r, plannedStart: r.plannedStart!, plannedEnd: r.plannedEnd! }));
    return {
      changes: windows.map((c) => ({
        ...c,
        conflicts: !OCCUPIES.includes(c.status)
          ? []
          : windows
              .filter((o) => o.id !== c.id && OCCUPIES.includes(o.status) && overlaps({ start: c.plannedStart, end: c.plannedEnd }, { start: o.plannedStart, end: o.plannedEnd }))
              .map((o) => ({ number: o.number, services: sharedServices(c.services, o.services) }))
              .filter((o) => o.services.length),
      })),
      blackouts,
    };
  }

  private async conflicts(change: Row) {
    if (!change.plannedStart || !change.plannedEnd || !change.services.length || CLOSED_CHANGE.includes(change.status) || change.status === 'review') return [];
    const others = await this.db
      .select({
        id: changes.id,
        number: changes.number,
        title: changes.title,
        status: changes.status,
        services: changes.services,
        plannedStart: changes.plannedStart,
        plannedEnd: changes.plannedEnd,
      })
      .from(changes)
      .where(
        and(
          inOrg(changes.orgId),
          ne(changes.id, change.id),
          inArray(changes.status, [...OCCUPIES]),
          lt(changes.plannedStart, change.plannedEnd),
          gt(changes.plannedEnd, change.plannedStart),
        ),
      )
      .orderBy(asc(changes.plannedStart));
    return others.map((o) => ({ ...o, services: sharedServices(change.services, o.services) })).filter((o) => o.services.length);
  }

  private async blackouts(change: Row) {
    if (!change.plannedStart || !change.plannedEnd || CLOSED_CHANGE.includes(change.status)) return [];
    return this.setup.blackoutsDuring({ start: change.plannedStart, end: change.plannedEnd });
  }

  private checkWindow({ plannedStart, plannedEnd }: { plannedStart?: Date | null; plannedEnd?: Date | null }) {
    if (plannedStart && plannedEnd && plannedStart >= plannedEnd) throw new BadRequestException('The planned end must be after the planned start');
  }

  /** Before its board is asked, or a standard change goes on the calendar. */
  private async readyToSchedule(row: Row) {
    const missing = missingForApproval(row);
    if (missing.length) throw new BadRequestException(`Fill in first: ${missing.join(', ')}`);
    const blackouts = await this.blackouts(row);
    if (blackouts.length && !row.overrideReason)
      throw new BadRequestException(`Its window is inside a blackout (${blackouts.map((b) => b.name).join(', ')}). Give an override reason, or plan it for another time.`);
    if (row.type === 'standard') {
      const template = row.templateId ? await this.db.query.changeTemplates.findFirst({ where: eq(changeTemplates.id, row.templateId) }) : null;
      if (!template?.approved) throw new ConflictException('Its template is no longer approved. Make it a normal change, so the board decides.');
    }
  }

  // ---------------------------------------------------------------- links

  async link(user: User, ref: string, record: string) {
    const change = await this.linkingChange(user, ref);
    const target = await this.writable(user, record);
    await this.db.transaction((tx) => this.addLink(tx, user, change, target));
    return this.findOne(user, change.id);
  }

  async unlink(user: User, ref: string, record: string) {
    const change = await this.linkingChange(user, ref);
    const target = await this.writable(user, record);
    await this.db.transaction(async (tx) => {
      const removed =
        target.kind === 'ticket'
          ? await tx
              .delete(changeTickets)
              .where(and(eq(changeTickets.changeId, change.id), eq(changeTickets.ticketId, target.id)))
              .returning({ id: changeTickets.changeId })
          : await tx
              .delete(changeProblems)
              .where(and(eq(changeProblems.changeId, change.id), eq(changeProblems.problemId, target.id)))
              .returning({ id: changeProblems.changeId });
      if (!removed.length) throw new ConflictException(`${target.number} isn’t linked to ${change.number}`);
      await this.auditLink(tx, user, change, target, false);
    });
    return this.findOne(user, change.id);
  }

  /** The changes a ticket or problem the person can see is linked to. */
  async linkedTo(user: User, record: string) {
    const isProblem = /^PRB/i.test(record);
    const { id } = isProblem ? await this.problems.findOne(user, record) : await this.tickets.findOne(user, record);
    await this.authorizationService.authorize(ChangePolicy, 'list', user);
    const linked = isProblem
      ? this.db.select({ id: changeProblems.changeId }).from(changeProblems).where(eq(changeProblems.problemId, id))
      : this.db.select({ id: changeTickets.changeId }).from(changeTickets).where(eq(changeTickets.ticketId, id));
    const items = await this.db
      .select({ id: changes.id, number: changes.number, title: changes.title, status: changes.status })
      .from(changes)
      .where(inArray(changes.id, linked))
      .orderBy(desc(changes.createdAt));
    const canLink = await this.writable(user, record).then(
      () => this.authorizationService.can(ChangePolicy, 'update', user),
      () => false,
    );
    return { items, canLink };
  }

  private async links(user: User, changeId: string) {
    const readable = (await this.access.ticketReadFilter(user)) ?? sql`false`;
    const [linkedTickets, linkedProblems] = await Promise.all([
      this.db
        .select({ id: tickets.id, number: tickets.number, title: tickets.title, type: tickets.type, status: tickets.status })
        .from(changeTickets)
        .innerJoin(tickets, eq(tickets.id, changeTickets.ticketId))
        .where(and(eq(changeTickets.changeId, changeId), readable))
        .orderBy(asc(tickets.number)),
      this.access.can(user, 'problems', 'read')
        ? this.db
            .select({ id: problems.id, number: problems.number, title: problems.title, status: problems.status })
            .from(changeProblems)
            .innerJoin(problems, eq(problems.id, changeProblems.problemId))
            .where(eq(changeProblems.changeId, changeId))
            .orderBy(asc(problems.number))
        : [],
    ]);
    return { tickets: linkedTickets, problems: linkedProblems };
  }

  private async linkingChange(user: User, ref: string) {
    const { id } = await this.findOne(user, ref);
    await this.authorizationService.authorize(ChangePolicy, 'update', user);
    const row = await this.row(id);
    if (CLOSED_CHANGE.includes(row.status)) throw new BadRequestException(`${row.number} is ${row.status}`);
    return row;
  }

  /** A ticket, change or problem by its number, when this person may see it. 404 otherwise. */
  async readable(user: User, record: string): Promise<LinkedRecord> {
    if (/^PRB/i.test(record)) return brief('problem', await this.problems.findOne(user, record));
    if (/^CHG/i.test(record)) return brief('change', await this.findOne(user, record));
    return brief('ticket', await this.tickets.findOne(user, record));
  }

  /** The same, when they may also change it: 404 when they can't see it, 403 when only that. */
  async writable(user: User, record: string): Promise<LinkedRecord> {
    const found = await this.readable(user, record);
    const may =
      found.kind === 'ticket' ? await this.access.canTicket(user, 'write', await this.tickets.row(found.id)) : this.access.can(user, found.kind === 'problem' ? 'problems' : 'changes', 'write');
    if (!may) throw new ForbiddenException(`You can’t change ${found.number}`);
    return found;
  }

  private async addLink(tx: Tx, user: User, change: Pick<Row, 'id' | 'number'>, target: LinkedRecord) {
    const added =
      target.kind === 'ticket'
        ? await tx.insert(changeTickets).values({ changeId: change.id, ticketId: target.id }).onConflictDoNothing().returning({ id: changeTickets.changeId })
        : await tx.insert(changeProblems).values({ changeId: change.id, problemId: target.id }).onConflictDoNothing().returning({ id: changeProblems.changeId });
    if (added.length) await this.auditLink(tx, user, change, target, true);
  }

  private async auditLink(tx: Tx, user: User, change: Pick<Row, 'id' | 'number'>, target: LinkedRecord, linked: boolean) {
    const edit = (value: string) => (linked ? { from: null, to: value } : { from: value, to: null });
    await this.audit(tx, change.id, user.id, linked ? 'linked' : 'unlinked', { record: edit(target.number) });
    await tx.insert(auditLog).values({
      orgId: orgId(),
      entityType: target.kind,
      entityId: target.id,
      actorId: user.id,
      action: linked ? 'change_linked' : 'change_unlinked',
      changes: { change: edit(change.number) },
    });
  }

  // ---------------------------------------------------------------- helpers

  /** The change's history, oldest first. */
  async activity(user: User, ref: string) {
    const { id } = await this.findOne(user, ref);
    return this.db
      .select({ id: auditLog.id, action: auditLog.action, changes: auditLog.changes, createdAt: auditLog.createdAt, actor: { id: users.id, name: users.name } })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(and(inOrg(auditLog.orgId), eq(auditLog.entityType, 'change'), eq(auditLog.entityId, id)))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id));
  }

  private async notifyAssigned(tx: Tx, changeId: string, actorId: string, groupId: string | null, assigneeId: string | null) {
    if (groupId || assigneeId) await this.notifications.notify(tx, { type: 'change_assigned', changeId, actorId, groupId, assigneeId });
  }

  private async save(tx: Tx, row: Row, set: Partial<Row>) {
    const updated = await tx
      .update(changes)
      .set(set)
      .where(and(eq(changes.id, row.id), eq(changes.status, row.status)))
      .returning({ id: changes.id });
    if (!updated.length) throw new ConflictException('The change moved on meanwhile; reload and try again');
  }

  private async row(id: string) {
    const row = await this.db.query.changes.findFirst({ where: and(eq(changes.id, id), inOrg(changes.orgId)) });
    if (!row) throw new NotFoundException('Change not found');
    return row;
  }

  audit(tx: Pick<Db, 'insert'>, entityId: string, actorId: string | null, action: string, edits?: Edits) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'change', entityId, actorId, action, changes: edits });
  }
}

const brief = (kind: LinkedRecord['kind'], { id, number }: { id: string; number: string }): LinkedRecord => ({ kind, id, number });
