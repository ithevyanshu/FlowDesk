import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../database/db.js';
import { auditLog, groups, PRIORITIES, SUBTASK_STATUSES, subtasks, tickets, users } from '../database/schema.js';
import { customFilterFields, filterSql, type FilterFields } from '../conditions/conditions.js';
import { nextNumber } from '../tenancy/numbers.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { AccessService } from '../access/access.service.js';
import { FieldsService } from '../fields/fields.service.js';
import { LIST_FIELDS, moreOf, sortsOf } from '../fields/list-fields.js';
import { RoutingService } from '../routing/routing.service.js';
import { sortOrder, TicketsService } from '../tickets/tickets.service.js';
import { EDITABLE } from '../tickets/workflow.js';
import { isStaff, type User } from '../users/user.js';
import { SubtaskPolicy } from './subtask.policy.js';
import { checkSubtaskTransition, OPEN_SUBTASK, subtaskTransitions } from './subtask-workflow.js';
import type { CreateSubtaskDto, ListSubtasksQuery, SubtaskTransitionDto, UpdateSubtaskDto } from './subtasks.schemas.js';

type Row = typeof subtasks.$inferSelect;
type Changes = Record<string, { from: unknown; to: unknown }>;

export const formatSubtaskNumber = (n: number) => `TASK${String(n).padStart(7, '0')}`;
const SUBTASK_NUMBER = /^TASK\d{7,}$/i;

const assignee = alias(users, 'assignee');
const createdBy = alias(users, 'created_by');
/** Columns a subtask list sorts by, by the keys the web app's columns use. */
const SUBTASK_SORTS = {
  number: subtasks.number,
  title: subtasks.title,
  status: subtasks.status,
  priority: subtasks.priority,
  parent: tickets.number,
  parentTitle: tickets.title,
  group: groups.name,
  assignee: assignee.name,
  opened: subtasks.createdAt,
  updated: subtasks.updatedAt,
  closed: subtasks.closedAt,
  sys_id: subtasks.id,
} as const;
/** Fields a subtask list's condition filter offers, by the keys the web app's columns use. */
export const SUBTASK_FILTERS: FilterFields = {
  number: { kind: 'text', expr: subtasks.number },
  title: { kind: 'text', expr: subtasks.title },
  description: { kind: 'text', expr: subtasks.description },
  status: { kind: 'choice', expr: subtasks.status, choices: SUBTASK_STATUSES },
  priority: { kind: 'choice', expr: subtasks.priority, choices: PRIORITIES },
  parent: { kind: 'text', expr: tickets.number },
  parentTitle: { kind: 'text', expr: tickets.title },
  group: { kind: 'text', expr: sql`(select ${groups.name} from ${groups} where ${groups.id} = ${subtasks.assignedGroupId})` },
  assignee: { kind: 'text', expr: sql`(select ${users.name} from ${users} where ${users.id} = ${subtasks.assigneeId})` },
  opened: { kind: 'date', expr: subtasks.createdAt },
  updated: { kind: 'date', expr: subtasks.updatedAt },
  closed: { kind: 'date', expr: subtasks.closedAt },
};
const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Subtasks: pieces of an incident or request handed to a group. The parent's own record
 * notes each one added and each one finished; the parent can't be resolved while any is open.
 */
@Injectable()
export class SubtasksService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly authorizationService: AuthorizationService,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
    private readonly routing: RoutingService,
    private readonly tickets: TicketsService,
  ) {}

  /** Adds a subtask to an open incident or request the caller may work. */
  async create(user: User, parentRef: string, input: CreateSubtaskDto) {
    await this.authorizationService.authorize(SubtaskPolicy, 'create', user);
    const parent = await this.tickets.row((await this.tickets.findOne(user, parentRef)).id);
    if (!(await this.access.canTicket(user, 'write', parent))) throw new ForbiddenException('You can’t change this ticket');
    if (!EDITABLE.includes(parent.status)) throw new BadRequestException('Subtasks are added while the ticket is being worked');

    const group = await this.group(input.assignedGroupId);
    const person = input.assigneeId ? await this.assignable(input.assigneeId, group) : null;
    const values = { title: input.title, description: input.description, priority: input.priority ?? parent.priority, group: group.id, assignee: person?.id ?? null };
    const custom = this.fields.prepare('subtasks', { values, custom: input.custom, state: 'open', scope: 'create' });
    return this.findOne(user, await this.insert(user, parent, { ...values, group, person, custom }));
  }

  /**
   * One raised by FlowDesk for someone who doesn't work the desk, such as HR's for a new joiner: it's
   * the caller that decides they may. Returns its id.
   */
  async raise(user: User, parentId: string, input: { title: string; assignedGroupId: string }) {
    const parent = await this.tickets.row(parentId);
    const group = await this.group(input.assignedGroupId);
    return this.insert(user, parent, { title: input.title, description: '', priority: parent.priority, group, person: null, custom: {} });
  }

  private insert(user: User, parent: { id: string; number: string }, v: { title: string; description: string; priority: Row['priority']; group: { id: string; name: string }; person: { id: string; name: string } | null; custom: Record<string, unknown> }) {
    const { group, person } = v;
    return this.db.transaction(async (tx) => {
      const n = await nextNumber(tx, 'subtask');
      const [row] = await tx
        .insert(subtasks)
        .values({
          orgId: orgId(),
          number: formatSubtaskNumber(n),
          parentId: parent.id,
          title: v.title,
          description: v.description,
          priority: v.priority,
          assignedGroupId: group.id,
          assigneeId: person?.id ?? null,
          createdById: user.id,
          custom: v.custom,
        })
        .returning();
      await this.audit(tx, 'subtask', row.id, user.id, 'created', {
        parent: { from: null, to: parent.number },
        group: { from: null, to: group.name },
        ...(person && { assignee: { from: null, to: person.name } }),
      });
      await this.audit(tx, 'ticket', parent.id, user.id, 'subtask_added', { subtask: { from: null, to: row.number }, group: { from: null, to: group.name } });
      return row.id;
    });
  }

  async findAll(user: User, query: ListSubtasksQuery) {
    const where = await this.listWhere(user, query);
    const result = await this.page(where, query);
    // The status changes allowed on each subtask, for the task board's lanes. Changing one also
    // needs write access to its parent: the change itself checks that.
    return {
      ...result,
      items: result.items.map(({ parentStatus, ...item }) => ({ ...item, moves: subtaskTransitions(item.status, EDITABLE.includes(parentStatus)) })),
    };
  }

  /** The subtasks a list shows, as a filter on `subtasks` joined to `tickets`. Exports use it too. */
  async listWhere(user: User, query: Omit<ListSubtasksQuery, 'page' | 'pageSize'>) {
    await this.authorizationService.authorize(SubtaskPolicy, 'view', user);
    const filters: SQL[] = [inOrg(subtasks.orgId)];
    if (query.parent) {
      const parent = await this.tickets.findOne(user, query.parent);
      filters.push(eq(subtasks.parentId, parent.id));
    }
    if (query.status?.length) filters.push(inArray(subtasks.status, query.status));
    if (query.state === 'open') filters.push(inArray(subtasks.status, [...OPEN_SUBTASK]));
    if (query.state === 'closed') filters.push(inArray(subtasks.status, ['complete', 'cancelled']));
    if (query.assignee === 'none') filters.push(isNull(subtasks.assigneeId));
    else if (query.assignee) filters.push(eq(subtasks.assigneeId, query.assignee === 'me' ? user.id : query.assignee));
    if (query.group === 'mine') {
      const mine = await this.routing.groupIdsOf(user.id);
      filters.push(mine.length ? inArray(subtasks.assignedGroupId, mine) : sql`false`);
    } else if (query.group) filters.push(eq(subtasks.assignedGroupId, query.group));
    if (query.q) filters.push(or(ilike(subtasks.number, likeContains(query.q)), ilike(subtasks.title, likeContains(query.q)), ilike(tickets.number, likeContains(query.q)))!);
    const condition = filterSql(query.filter, { ...SUBTASK_FILTERS, ...LIST_FIELDS.subtasks, ...customFilterFields(this.fields.fields('subtasks'), subtasks.custom) });
    if (condition) filters.push(condition);
    return and(...filters)!;
  }

  private async page(where: SQL, query: ListSubtasksQuery) {

    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: subtasks.id,
          number: subtasks.number,
          status: subtasks.status,
          priority: subtasks.priority,
          title: subtasks.title,
          custom: subtasks.custom,
          createdAt: subtasks.createdAt,
          updatedAt: subtasks.updatedAt,
          closedAt: subtasks.closedAt,
          more: moreOf(LIST_FIELDS.subtasks),
          parent: { id: tickets.id, number: tickets.number, title: tickets.title, type: tickets.type },
          parentStatus: tickets.status,
          groupName: groups.name,
          assigneeName: assignee.name,
        })
        .from(subtasks)
        .innerJoin(tickets, eq(tickets.id, subtasks.parentId))
        .innerJoin(groups, eq(groups.id, subtasks.assignedGroupId))
        .leftJoin(assignee, eq(assignee.id, subtasks.assigneeId))
        .where(where)
        .orderBy(
          ...[sortOrder({ ...SUBTASK_SORTS, ...sortsOf(LIST_FIELDS.subtasks) }, subtasks.custom, query), query.parent ? asc(subtasks.createdAt) : desc(subtasks.createdAt), desc(subtasks.number)].filter((o) => !!o),
        )
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(subtasks).innerJoin(tickets, eq(tickets.id, subtasks.parentId)).where(where),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  /** By id or number (TASK0001001). 404 when missing or not visible. */
  async findOne(user: User, ref: string) {
    if (!(await this.authorizationService.can(SubtaskPolicy, 'view', user))) throw new NotFoundException('Subtask not found');
    const [row] = await this.db
      .select({
        subtask: subtasks,
        parent: { id: tickets.id, number: tickets.number, title: tickets.title, type: tickets.type, status: tickets.status },
        group: { id: groups.id, name: groups.name },
        assignee: { id: assignee.id, name: assignee.name },
        createdBy: { id: createdBy.id, name: createdBy.name },
      })
      .from(subtasks)
      .innerJoin(tickets, eq(tickets.id, subtasks.parentId))
      .innerJoin(groups, eq(groups.id, subtasks.assignedGroupId))
      .innerJoin(createdBy, eq(createdBy.id, subtasks.createdById))
      .leftJoin(assignee, eq(assignee.id, subtasks.assigneeId))
      .where(and(inOrg(subtasks.orgId), SUBTASK_NUMBER.test(ref) ? eq(subtasks.number, ref.toUpperCase()) : eq(subtasks.id, ref)));
    if (!row) throw new NotFoundException('Subtask not found');
    const { subtask, ...related } = row;
    const parentOpen = EDITABLE.includes(row.parent.status);
    const canWrite = await this.authorizationService.can(SubtaskPolicy, 'update', user);
    const { assignedGroupId: _g, assigneeId: _a, createdById: _c, parentId: _p, ...fields } = subtask;
    return {
      ...fields,
      ...related,
      allowedTransitions: canWrite ? subtaskTransitions(subtask.status, parentOpen) : [],
      canEdit: canWrite && OPEN_SUBTASK.includes(subtask.status),
    };
  }

  async update(user: User, ref: string, input: UpdateSubtaskDto) {
    await this.authorizationService.authorize(SubtaskPolicy, 'update', user);
    const before = await this.findOne(user, ref);
    const row = await this.row(before.id);
    if (!OPEN_SUBTASK.includes(row.status)) throw new BadRequestException('Reopen the subtask to change it');

    const set: Partial<Row> = {};
    const changes: Changes = {};
    for (const key of ['title', 'description', 'priority'] as const) {
      if (input[key] !== undefined && input[key] !== row[key]) {
        set[key] = input[key] as never;
        changes[key] = { from: row[key], to: input[key] };
      }
    }
    let group = before.group;
    if (input.assignedGroupId && input.assignedGroupId !== row.assignedGroupId) {
      const next = await this.group(input.assignedGroupId);
      set.assignedGroupId = next.id;
      changes.group = { from: group.name, to: next.name };
      group = next;
    }
    if (input.assigneeId !== undefined && input.assigneeId !== row.assigneeId) {
      const person = input.assigneeId ? await this.assignable(input.assigneeId, group) : null;
      set.assigneeId = person?.id ?? null;
      changes.assignee = { from: before.assignee?.name ?? null, to: person?.name ?? null };
    } else if (set.assignedGroupId && row.assigneeId && !(await this.routing.isMember(set.assignedGroupId, row.assigneeId))) {
      // A new group: the current assignee stays only if they're in it.
      set.assigneeId = null;
      changes.assignee = { from: before.assignee?.name ?? null, to: null };
    }

    const after = { ...row, ...set };
    const custom = this.fields.prepare('subtasks', { values: this.values(after), custom: input.custom, before: row.custom, state: row.status, scope: 'update' });
    Object.assign(changes, this.fields.describeChanges('subtasks', row.custom, custom));
    if (input.custom) set.custom = custom;
    if (!Object.keys(changes).length) return before;

    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(subtasks)
        .set(set)
        .where(and(eq(subtasks.id, row.id), eq(subtasks.status, row.status)))
        .returning({ id: subtasks.id });
      if (!updated.length) throw new ConflictException('The subtask changed meanwhile; reload and try again');
      await this.audit(tx, 'subtask', row.id, user.id, 'updated', changes);
    });
    return this.findOne(user, row.id);
  }

  async transition(user: User, ref: string, { to, note }: SubtaskTransitionDto) {
    await this.authorizationService.authorize(SubtaskPolicy, 'update', user);
    const before = await this.findOne(user, ref);
    const row = await this.row(before.id);
    const check = checkSubtaskTransition(row.status, to, EDITABLE.includes(before.parent.status), note);
    if (!check.ok) {
      if (check.reason === 'note_required') throw new BadRequestException(to === 'complete' ? 'Say what was done' : 'A reason is required');
      throw new BadRequestException(`A subtask can’t move from ${row.status.replace('_', ' ')} to ${to.replace('_', ' ')}`);
    }
    // The state's field rules apply on the way in, e.g. a field that must be filled to complete.
    this.fields.prepare('subtasks', { values: this.values(row), before: row.custom, state: to, scope: 'update' });
    const text = note?.trim() || null;
    const now = new Date();
    const set: Partial<Row> = { status: to };
    if (to === 'in_progress') {
      if (row.status === 'on_hold') set.onHoldReason = null;
      if (row.status === 'complete' || row.status === 'cancelled') Object.assign(set, { closeNote: null, closedAt: null });
      // Starting work takes it, for a member of its group.
      if (row.status === 'open' && !row.assigneeId && isStaff(user) && (await this.routing.isMember(row.assignedGroupId, user.id))) set.assigneeId = user.id;
    }
    if (to === 'on_hold') set.onHoldReason = text;
    if (to === 'complete' || to === 'cancelled') Object.assign(set, { closeNote: text, closedAt: now, onHoldReason: null });

    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(subtasks)
        .set(set)
        .where(and(eq(subtasks.id, row.id), eq(subtasks.status, row.status)))
        .returning({ id: subtasks.id });
      if (!updated.length) throw new ConflictException('The subtask changed meanwhile; reload and try again');
      if (set.assigneeId) await this.audit(tx, 'subtask', row.id, user.id, 'updated', { assignee: { from: null, to: user.name } });
      await this.audit(tx, 'subtask', row.id, user.id, 'status_changed', {
        status: { from: row.status, to },
        ...(text && { [check.rule.requires === 'note' ? 'note' : 'reason']: { from: null, to: text } }),
      });
      if (to === 'complete' || to === 'cancelled') {
        await this.audit(tx, 'ticket', row.parentId, user.id, 'subtask_closed', { subtask: { from: null, to: row.number }, status: { from: row.status, to } });
      } else if (row.status === 'complete' || row.status === 'cancelled') {
        await this.audit(tx, 'ticket', row.parentId, user.id, 'subtask_reopened', { subtask: { from: null, to: row.number } });
      }
    });
    return this.findOne(user, row.id);
  }

  /** The subtask's history, oldest first. */
  async activity(user: User, ref: string) {
    const { id } = await this.findOne(user, ref);
    return this.db
      .select({ id: auditLog.id, action: auditLog.action, changes: auditLog.changes, createdAt: auditLog.createdAt, actor: { id: users.id, name: users.name } })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(and(inOrg(auditLog.orgId), eq(auditLog.entityType, 'subtask'), eq(auditLog.entityId, id)))
      .orderBy(asc(auditLog.createdAt), asc(auditLog.id));
  }

  /** Built-in field values by the names field rules use. */
  private values(row: Pick<Row, 'title' | 'description' | 'priority' | 'assignedGroupId' | 'assigneeId'>) {
    return { title: row.title, description: row.description, priority: row.priority, group: row.assignedGroupId, assignee: row.assigneeId };
  }

  private async row(id: string) {
    const row = await this.db.query.subtasks.findFirst({ where: and(eq(subtasks.id, id), inOrg(subtasks.orgId)) });
    if (!row) throw new NotFoundException('Subtask not found');
    return row;
  }

  private async group(id: string) {
    const group = await this.db.query.groups.findFirst({ where: and(eq(groups.id, id), inOrg(groups.orgId)) });
    if (!group) throw new BadRequestException('Group not found');
    return { id: group.id, name: group.name };
  }

  /** An assignee is an active agent in the subtask's group. */
  private async assignable(userId: string, group: { id: string; name: string }) {
    const person = await this.db.query.users.findFirst({ where: and(eq(users.id, userId), inOrg(users.orgId)) });
    if (!person?.active || !isStaff(person)) throw new BadRequestException('Assignee must be an active agent');
    if (!(await this.routing.isMember(group.id, person.id))) throw new BadRequestException(`${person.name} is not a member of ${group.name}`);
    return { id: person.id, name: person.name };
  }

  private audit(tx: Pick<Db, 'insert'>, entityType: 'ticket' | 'subtask', entityId: string, actorId: string | null, action: string, changes?: Changes) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType, entityId, actorId, action, changes });
  }
}
