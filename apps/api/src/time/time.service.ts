import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import { CustomersService } from '../crm/customers.service.js';
import type { Db } from '../database/db.js';
import { auditLog, categories, companies, groupMembers, groups, organisations, subtasks, tickets, timeEntries, timers, users } from '../database/schema.js';
import { SubtasksService } from '../subtasks/subtasks.service.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { hasRole, isStaff, type User } from '../users/user.js';
import { MAX_MINUTES, type LogTimeDto, type TimeRange, type TimeReport, type UpdateTimeDto } from './time.schemas.js';

/** How long people may correct what they logged; their managers always can. */
export const EDIT_DAYS = 7;

type Entry = typeof timeEntries.$inferSelect;
interface Subject {
  kind: 'ticket' | 'subtask';
  id: string;
  number: string;
  /** Closed for good: nothing more goes on it. */
  locked: boolean;
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.REPORT_TIME_ZONE ?? 'Asia/Kolkata' }).format(new Date());

/** Time the desk spends on tickets and subtasks. Requesters are never told of it. */
@Injectable()
export class TimeService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly tickets: TicketsService,
    private readonly subtasks: SubtasksService,
    private readonly customers: CustomersService,
  ) {}

  /** A record's entries, newest day first. A ticket's include its subtasks'. */
  async forRecord(user: User, ref: string) {
    const { subject, canLog } = await this.subject(user, ref);
    const rows = await this.db
      .select({ entry: timeEntries, person: { id: users.id, name: users.name }, subtask: subtasks.number })
      .from(timeEntries)
      .innerJoin(users, eq(users.id, timeEntries.userId))
      .leftJoin(subtasks, eq(subtasks.id, timeEntries.subtaskId))
      .where(subject.kind === 'ticket' ? or(eq(timeEntries.ticketId, subject.id), eq(subtasks.parentId, subject.id)) : eq(timeEntries.subtaskId, subject.id))
      .orderBy(desc(timeEntries.workDate), desc(timeEntries.createdAt));
    const managed = await this.managed(user);
    const entries = rows.map(({ entry, ...r }) => ({
      id: entry.id,
      minutes: entry.minutes,
      workDate: entry.workDate,
      note: entry.note,
      billable: entry.billable,
      ...r,
      canEdit: this.mayEdit(user, entry, managed),
    }));
    const sum = (list: typeof entries) => list.reduce((n, e) => n + e.minutes, 0);
    const org = await this.db.query.organisations.findFirst({ where: eq(organisations.id, orgId()), columns: { requireTime: true } });
    return {
      entries,
      total: sum(entries),
      /** Of that, on its subtasks. */
      subtasks: sum(entries.filter((e) => subject.kind === 'ticket' && e.subtask)),
      canLog: canLog && !subject.locked,
      required: subject.kind === 'ticket' && !!org?.requireTime,
      timer: await this.timer(user),
    };
  }

  async log(user: User, ref: string, input: LogTimeDto) {
    const subject = await this.writable(user, ref);
    await this.insert(this.db, user, subject, input);
    return this.forRecord(user, subject.number);
  }

  async update(user: User, id: string, input: UpdateTimeDto) {
    const entry = await this.editable(user, id);
    const changes = Object.fromEntries(
      (['minutes', 'workDate', 'note', 'billable'] as const).filter((k) => input[k] !== undefined && input[k] !== entry[k]).map((k) => [k, { from: entry[k], to: input[k] }]),
    );
    if (Object.keys(changes).length)
      await this.db.transaction(async (tx) => {
        await tx.update(timeEntries).set(input).where(eq(timeEntries.id, id));
        await this.audit(tx, id, user.id, 'updated', changes);
      });
    return { id };
  }

  async remove(user: User, id: string) {
    const entry = await this.editable(user, id);
    await this.db.transaction(async (tx) => {
      await tx.delete(timeEntries).where(eq(timeEntries.id, id));
      await this.audit(tx, id, user.id, 'deleted', { minutes: { from: entry.minutes, to: null }, workDate: { from: entry.workDate, to: null }, person: { from: entry.userId, to: null } });
    });
    return { id };
  }

  // ---------------------------------------------------------------- timer

  /** The one timer this person has running, kept here so it survives page loads and other devices. */
  async timer(user: User) {
    const [row] = await this.db
      .select({ startedAt: timers.startedAt, record: sql<string>`coalesce(${subtasks.number}, ${tickets.number})` })
      .from(timers)
      .leftJoin(tickets, eq(tickets.id, timers.ticketId))
      .leftJoin(subtasks, eq(subtasks.id, timers.subtaskId))
      .where(eq(timers.userId, user.id));
    return row ?? null;
  }

  async start(user: User, ref: string) {
    const subject = await this.writable(user, ref);
    const started = await this.db
      .insert(timers)
      .values({ userId: user.id, ...column(subject) })
      .onConflictDoNothing()
      .returning({ id: timers.userId });
    if (!started.length) {
      const running = await this.timer(user);
      throw new ConflictException(`Your timer is already running${running ? ` on ${running.record}` : ''}. Stop it first`);
    }
    return this.timer(user);
  }

  /** Stops the timer and logs what it measured, or the minutes given instead. */
  async stop(user: User, input: UpdateTimeDto) {
    const running = await this.timer(user);
    if (!running) throw new ConflictException('Your timer isn’t running');
    const subject = await this.writable(user, running.record);
    const measured = Math.max(1, Math.round((Date.now() - running.startedAt.getTime()) / 60_000));
    if (!input.minutes && measured > MAX_MINUTES) throw new BadRequestException('The timer ran for over a day. Say how many minutes you worked');
    await this.db.transaction(async (tx) => {
      // Only whoever removes the timer logs its time: two clicks don't log it twice.
      const stopped = await tx
        .delete(timers)
        .where(and(eq(timers.userId, user.id), eq(timers.startedAt, running.startedAt)))
        .returning({ id: timers.userId });
      if (!stopped.length) throw new ConflictException('Your timer isn’t running');
      await this.insert(tx, user, subject, { ...input, minutes: input.minutes ?? measured });
    });
    return this.forRecord(user, subject.number);
  }

  async discard(user: User) {
    await this.db.delete(timers).where(eq(timers.userId, user.id));
  }

  // ---------------------------------------------------------------- reports

  /** Minutes per group, agent, category, ticket or customer. A subtask's time counts for its own group and its parent ticket. */
  async report(user: User, by: TimeReport, range: Omit<TimeRange, 'by'>, limit = 500) {
    if (by === 'company' && !this.customers.sees(user).company) throw new ForbiddenException('You can’t see companies');
    const t = await this.visible(user, range);
    const [id, label] = { group: [t.groupId, t.group], agent: [t.personId, t.personName], category: [t.categoryId, t.category], ticket: [t.ticketId, t.ticket], company: [t.companyId, t.company] }[by];
    const minutes = sql<number>`coalesce(sum(${t.minutes}), 0)::int`;
    const billable = sql<number>`coalesce(sum(${t.minutes}) filter (where ${t.billable}), 0)::int`;
    const entries = sql<number>`count(*)::int`;
    const [rows, [total]] = await Promise.all([
      this.db
        .select({
          id,
          label: sql<string | null>`${label}`,
          title: by === 'ticket' ? sql<string | null>`min(${t.title})` : sql<string | null>`null`,
          minutes,
          billable,
          entries,
          tickets: sql<number>`count(distinct ${t.ticketId})::int`,
        })
        .from(t)
        .groupBy(id, label)
        .orderBy(desc(minutes), asc(label))
        .limit(limit),
      this.db.select({ minutes, billable, entries }).from(t),
    ]);
    return { by, rows, total, everyone: hasRole(user, 'manager', 'admin') };
  }

  /** One row per entry, for exports. */
  async entries(user: User, range: Omit<TimeRange, 'by'>, limit: number) {
    const t = await this.visible(user, range);
    return this.db.select().from(t).orderBy(asc(t.workDate), asc(t.loggedAt)).limit(limit);
  }

  /**
   * The entries this person may report on, each with the ticket, group and category it counts
   * towards. Managers and admins see everyone's; agents their own, and those of people whose
   * group they manage.
   */
  private async visible(user: User, { from, to, company }: Omit<TimeRange, 'by'>) {
    if (!isStaff(user)) throw new ForbiddenException('Only the desk sees time');
    const filters: (SQL | undefined)[] = [inOrg(timeEntries.orgId), (await this.access.ticketReadFilter(user)) ?? sql`false`];
    if (!hasRole(user, 'manager', 'admin')) filters.push(inArray(timeEntries.userId, [user.id, ...(await this.managed(user))]));
    if (company) filters.push(eq(tickets.companyId, (await this.customers.company(user, company)).id));
    if (from) filters.push(gte(timeEntries.workDate, from));
    if (to) filters.push(lte(timeEntries.workDate, to));
    return this.db
      .select({
        id: sql<string>`${timeEntries.id}`.as('entry_id'),
        workDate: timeEntries.workDate,
        personId: sql<string>`${users.id}`.as('person_id'),
        personName: sql<string>`${users.name}`.as('person_name'),
        person: sql<string>`${users.email}`.as('person'),
        ticketId: sql<string>`${tickets.id}`.as('on_ticket_id'),
        ticket: sql<string>`${tickets.number}`.as('ticket'),
        subtask: sql<string | null>`${subtasks.number}`.as('subtask'),
        title: sql<string>`${tickets.title}`.as('ticket_title'),
        groupId: sql<string | null>`${groups.id}`.as('group_id'),
        group: sql<string | null>`${groups.name}`.as('group_name'),
        categoryId: sql<string | null>`${categories.id}`.as('category_id'),
        category: sql<string | null>`${categories.name}`.as('category'),
        companyId: sql<string | null>`${companies.id}`.as('company_id'),
        company: sql<string | null>`${companies.name}`.as('company'),
        minutes: timeEntries.minutes,
        billable: timeEntries.billable,
        note: timeEntries.note,
        loggedAt: sql<Date>`${timeEntries.createdAt}`.mapWith(timeEntries.createdAt).as('logged_at'),
      })
      .from(timeEntries)
      .innerJoin(users, eq(users.id, timeEntries.userId))
      .leftJoin(subtasks, eq(subtasks.id, timeEntries.subtaskId))
      .innerJoin(tickets, eq(tickets.id, sql`coalesce(${timeEntries.ticketId}, ${subtasks.parentId})`))
      .leftJoin(groups, eq(groups.id, sql`coalesce(${subtasks.assignedGroupId}, ${tickets.assignedGroupId})`))
      .leftJoin(categories, eq(categories.id, tickets.categoryId))
      .leftJoin(companies, eq(companies.id, tickets.companyId))
      .where(and(...filters))
      .as('t');
  }

  // ---------------------------------------------------------------- helpers

  private async insert(tx: Pick<Db, 'insert'>, user: User, subject: Subject, input: LogTimeDto) {
    const [row] = await tx
      .insert(timeEntries)
      .values({ orgId: orgId(), userId: user.id, ...column(subject), workDate: today(), ...input })
      .returning({ id: timeEntries.id });
    await this.audit(tx, row.id, user.id, 'created', { record: { from: null, to: subject.number }, minutes: { from: null, to: input.minutes } });
  }

  /** The ticket or subtask, when this person may see it and works for the desk. */
  private async subject(user: User, ref: string): Promise<{ subject: Subject; canLog: boolean }> {
    if (!isStaff(user)) throw new ForbiddenException('Only the desk sees time');
    if (/^TASK/i.test(ref)) {
      const { id, number, parent } = await this.subtasks.findOne(user, ref);
      return { subject: { kind: 'subtask', id, number, locked: isLocked(parent.status) }, canLog: this.access.can(user, 'subtasks', 'write') };
    }
    const ticket = await this.tickets.row((await this.tickets.findOne(user, ref)).id);
    return { subject: { kind: 'ticket', id: ticket.id, number: ticket.number, locked: isLocked(ticket.status) }, canLog: await this.access.canTicket(user, 'write', ticket) };
  }

  private async writable(user: User, ref: string) {
    const { subject, canLog } = await this.subject(user, ref);
    if (!canLog) throw new ForbiddenException(`You can’t change ${subject.number}`);
    if (subject.locked) throw new BadRequestException(`${subject.number} is closed, so no more time goes on it`);
    return subject;
  }

  private async editable(user: User, id: string) {
    const entry = await this.db.query.timeEntries.findFirst({ where: and(eq(timeEntries.id, id), inOrg(timeEntries.orgId)) });
    if (!entry || !isStaff(user)) throw new NotFoundException('No such time entry');
    if (!this.mayEdit(user, entry, await this.managed(user)))
      throw new ForbiddenException(entry.userId === user.id ? `Time can be changed for ${EDIT_DAYS} days. Ask your group’s manager` : 'Only they or their group’s manager can change this');
    return entry;
  }

  private mayEdit(user: User, entry: Entry, managed: string[]) {
    if (hasRole(user, 'admin') || managed.includes(entry.userId)) return true;
    return entry.userId === user.id && entry.createdAt.getTime() > Date.now() - EDIT_DAYS * 86_400_000;
  }

  /** Everyone in the groups this person manages. */
  private async managed(user: User) {
    const rows = await this.db
      .selectDistinct({ id: groupMembers.userId })
      .from(groupMembers)
      .innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(and(eq(groups.managerId, user.id), inOrg(groups.orgId)));
    return rows.map((r) => r.id);
  }

  private audit(tx: Pick<Db, 'insert'>, entityId: string, actorId: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'time_entry', entityId, actorId, action, changes });
  }
}

const column = (s: Subject) => (s.kind === 'ticket' ? { ticketId: s.id } : { subtaskId: s.id });
const isLocked = (status: string) => status === 'closed' || status === 'rejected';
