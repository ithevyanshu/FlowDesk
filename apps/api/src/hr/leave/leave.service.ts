import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import { AccessService } from '../../access/access.service.js';
import { dayIn } from '../../crm/days.js';
import type { Db } from '../../database/db.js';
import { employees, leaveEntries, leaveRequests, leaveTypes, users, type LeaveState } from '../../database/schema.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { inOrg, orgId } from '../../tenancy/tenant.js';
import type { User } from '../../users/user.js';
import { parseCsv } from '../../users/user-import.js';
import { OWN_ROW } from '../csv.js';
import { EmployeesService, type Employee } from '../employees.service.js';
import { byEmployee, hrPeople, logHr, logHrEach, type HrActor, type Tx } from '../hr-people.service.js';
import { HrSettingsService } from '../hr-settings.service.js';
import { seal, unseal } from '../private-details.js';
import { byLeaveYear, credits, leaveDays, leaveYear, plusDays, round2, type Span } from './leave-days.js';
import type { AdjustLeaveDto, AskLeaveDto, CreateLeaveTypeDto, DecideLeaveDto, LeaveSpanDto, UpdateLeaveTypeDto } from './leave.schemas.js';

type LeaveType = typeof leaveTypes.$inferSelect;
type Request = typeof leaveRequests.$inferSelect;
const today = () => dayIn(new Date());
const daysText = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** To start from, not advice: HR sets the numbers its own policy has. */
const STARTER: CreateLeaveTypeDto[] = [
  { name: 'Casual leave', accrual: 'monthly', yearlyDays: 12, carryForwardDays: 0 },
  { name: 'Sick leave', accrual: 'yearly', yearlyDays: 12, carryForwardDays: 0 },
  { name: 'Earned leave', accrual: 'monthly', yearlyDays: 15, carryForwardDays: 30 },
  { name: 'Unpaid leave', accrual: 'none', paid: false, employmentTypes: ['permanent', 'fixed_term', 'intern', 'contractor'] },
];

/**
 * Leave: types, balances and requests. A balance is the sum of its entries, which are only ever
 * added. The employee and HR see everything about a request; whoever decides it sees the dates and
 * the type, never the reason.
 */
@Injectable()
export class LeaveService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly people: EmployeesService,
    private readonly settings: HrSettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- types

  types() {
    return this.db.select().from(leaveTypes).where(inOrg(leaveTypes.orgId)).orderBy(asc(sql`lower(${leaveTypes.name})`));
  }

  async addType(user: User, input: CreateLeaveTypeDto) {
    await this.checkName(input.name);
    await this.db.transaction(async (tx) => {
      await tx.insert(leaveTypes).values({ ...input, orgId: orgId(), startsOn: today() });
      await logHr(tx, user, 'leave_type_added', null, { name: { from: null, to: input.name } });
    });
    await this.credit();
    return this.types();
  }

  /** The usual four, for a workspace that has none. */
  async addStarter(user: User) {
    if ((await this.types()).length) throw new ConflictException('There are leave types here already');
    for (const type of STARTER) await this.addType(user, type);
    return this.types();
  }

  async updateType(user: User, id: string, input: UpdateLeaveTypeDto) {
    const [before] = await this.db.select().from(leaveTypes).where(and(eq(leaveTypes.id, id), inOrg(leaveTypes.orgId)));
    if (!before) throw new NotFoundException('No such leave type');
    if (input.name && input.name.toLowerCase() !== before.name.toLowerCase()) await this.checkName(input.name);
    const changed = (Object.keys(input) as (keyof UpdateLeaveTypeDto)[]).filter((k) => input[k] !== undefined && String(input[k]) !== String(before[k]));
    if (changed.length) {
      await this.db.transaction(async (tx) => {
        await tx.update(leaveTypes).set(input).where(eq(leaveTypes.id, id));
        await logHr(tx, user, 'leave_type_changed', null, { name: { from: before.name, to: input.name ?? before.name }, ...Object.fromEntries(changed.filter((k) => k !== 'name').map((k) => [k, { from: before[k], to: input[k] }])) });
      });
      await this.credit();
    }
    return this.types();
  }

  private async checkName(name: string) {
    const [same] = await this.db.select({ id: leaveTypes.id }).from(leaveTypes).where(and(inOrg(leaveTypes.orgId), sql`lower(${leaveTypes.name}) = lower(${name})`));
    if (same) throw new ConflictException('There’s a leave type with that name already');
  }

  // ---------------------------------------------------------------- balances

  /**
   * Credits what's due by a day and drops what a new leave year doesn't keep. Every entry has a key
   * that can be used once, so running it twice, or on two servers, adds nothing twice.
   */
  async credit(day = today(), employeeId?: string) {
    const { leaveYearStart: start } = await this.settings.get();
    const [types, everyone] = await Promise.all([
      this.db.select().from(leaveTypes).where(and(inOrg(leaveTypes.orgId), eq(leaveTypes.active, true), ne(leaveTypes.accrual, 'none'))),
      this.db.select().from(employees).where(and(inOrg(employees.orgId), ne(employees.status, 'left'), employeeId ? eq(employees.id, employeeId) : undefined)),
    ]);
    const { from } = leaveYear(day, start);
    let added = 0;
    for (const type of types) {
      const old = new Map(
        (
          await this.db
            .select({ id: leaveEntries.employeeId, days: sql<number>`sum(${leaveEntries.days})::float` })
            .from(leaveEntries)
            .where(and(eq(leaveEntries.typeId, type.id), sql`${leaveEntries.day} < ${from}`))
            .groupBy(leaveEntries.employeeId)
        ).map((r) => [r.id, r.days]),
      );
      const rows = everyone.flatMap((e) => {
        const base = { orgId: orgId(), employeeId: e.id, typeId: type.id };
        const over = round2((old.get(e.id) ?? 0) - type.carryForwardDays);
        const lapsed = over > 0 ? [{ ...base, kind: 'lapsed' as const, days: -over, day: from, key: `lapsed:${from}`, reason: `Over the ${daysText(type.carryForwardDays)} kept from last year` }] : [];
        if (!type.employmentTypes.includes(e.type)) return lapsed;
        const since = [type.startsOn, e.joinedOn ?? type.startsOn].sort().at(-1)!;
        // Someone working their notice earns until their last day, not after.
        const until = e.lastWorkingDay && e.lastWorkingDay < day ? e.lastWorkingDay : day;
        return [...lapsed, ...credits({ accrual: type.accrual, yearlyDays: type.yearlyDays, since, today: until, yearStart: start }).map((c) => ({ ...base, ...c, kind: 'accrued' as const }))];
      });
      for (let i = 0; i < rows.length; i += 500) added += (await this.db.insert(leaveEntries).values(rows.slice(i, i + 500)).onConflictDoNothing().returning({ id: leaveEntries.id })).length;
    }
    return added;
  }

  /** Each type's balance to the end of a leave year, with what's asked for and not decided. */
  private async balances(employee: Pick<Employee, 'id' | 'type'>, until: string, db: Pick<Db, 'select'> = this.db) {
    const [types, sums, waiting] = await Promise.all([
      this.types(),
      db.select({ typeId: leaveEntries.typeId, days: sql<number>`sum(${leaveEntries.days})::float` }).from(leaveEntries).where(and(eq(leaveEntries.employeeId, employee.id), lte(leaveEntries.day, until))).groupBy(leaveEntries.typeId),
      db.select({ typeId: leaveRequests.typeId, days: sql<number>`sum(${leaveRequests.days})::float` }).from(leaveRequests).where(and(eq(leaveRequests.employeeId, employee.id), eq(leaveRequests.state, 'pending'), lte(leaveRequests.fromDay, until))).groupBy(leaveRequests.typeId),
    ]);
    return types
      .map((t) => ({
        typeId: t.id,
        name: t.name,
        paid: t.paid,
        halfDays: t.halfDays,
        documentNeeded: t.documentNeeded,
        yearlyDays: t.accrual === 'none' ? null : t.yearlyDays,
        /** Null: there's no balance to run out of. */
        balance: t.accrual === 'none' ? null : round2(sums.find((s) => s.typeId === t.id)?.days ?? 0),
        pending: round2(waiting.find((s) => s.typeId === t.id)?.days ?? 0),
        usable: t.active && t.employmentTypes.includes(employee.type),
      }))
      .filter((t) => t.usable || t.balance);
  }

  /** The person asking's own leave. */
  async mine(user: User) {
    const employee = await this.self(user);
    const { to, from } = leaveYear(today(), (await this.settings.get()).leaveYearStart);
    const approver = await this.approver(employee);
    const [standIn] = employee.standInId ? await this.db.select({ id: employees.id, number: employees.number, name: employees.name }).from(employees).where(eq(employees.id, employee.standInId)) : [];
    return { year: { from, to }, balances: await this.balances(employee, to), requests: await this.requests(eq(leaveRequests.employeeId, employee.id), true), approver: approver?.name ?? 'HR', standIn: standIn ?? null };
  }

  /** Someone's balances with every entry behind them: for HR, and for themselves. */
  async ofEmployee(user: User, ref: string) {
    const { employee, level } = await this.people.open(user, ref);
    if (level !== 'hr' && level !== 'self') throw new ForbiddenException('Only the employee and HR see leave balances');
    const { to, from } = leaveYear(today(), (await this.settings.get()).leaveYearStart);
    const entries = await this.db
      .select({ id: leaveEntries.id, type: leaveTypes.name, kind: leaveEntries.kind, days: leaveEntries.days, day: leaveEntries.day, reason: leaveEntries.reason, request: leaveRequests.number, actor: leaveEntries.actorName })
      .from(leaveEntries)
      .innerJoin(leaveTypes, eq(leaveTypes.id, leaveEntries.typeId))
      .leftJoin(leaveRequests, eq(leaveRequests.id, leaveEntries.requestId))
      .where(eq(leaveEntries.employeeId, employee.id))
      .orderBy(desc(leaveEntries.day), desc(leaveEntries.createdAt))
      .limit(300);
    return { year: { from, to }, balances: await this.balances(employee, to), entries, requests: await this.requests(eq(leaveRequests.employeeId, employee.id), true) };
  }

  async adjust(user: User, ref: string, { typeId, days, reason }: AdjustLeaveDto) {
    const { employee } = await this.people.open(user, ref);
    if (employee.userId === user.id) throw new ForbiddenException('Someone else in HR changes your balance');
    const type = await this.type(typeId);
    await this.db.transaction(async (tx) => {
      await tx.insert(leaveEntries).values({ orgId: orgId(), employeeId: employee.id, typeId, kind: 'adjusted', days, day: today(), reason, actorName: user.name });
      await logHr(tx, user, 'leave_adjusted', employee.id, { [type.name]: { from: null, to: `${days > 0 ? '+' : ''}${days}` } });
    });
    return this.ofEmployee(user, employee.id);
  }

  // ---------------------------------------------------------------- asking

  /** What a request would take, before it's sent. */
  async preview(user: User, input: LeaveSpanDto) {
    const employee = await this.whose(user, input.employee);
    const { taken, free, days } = await this.count(employee, input);
    const type = await this.type(input.typeId);
    return { days, free, left: days && type.accrual !== 'none' ? await this.left(employee, type, taken) : null };
  }

  async ask(user: User, input: AskLeaveDto) {
    const employee = await this.whose(user, input.employee);
    const byHr = input.employee !== undefined && employee.userId !== user.id;
    const type = await this.type(input.typeId);
    if (!type.active || !type.employmentTypes.includes(employee.type)) throw new BadRequestException(`${type.name} isn’t open to ${byHr ? 'them' : 'you'}`);
    if (!type.halfDays && (input.halfStart || input.halfEnd)) throw new BadRequestException(`${type.name} is taken in whole days`);
    const { taken, days } = await this.count(employee, input);
    if (!days) throw new BadRequestException('Those are all days off already');
    if (employee.joinedOn && input.fromDay < employee.joinedOn) throw new BadRequestException('That’s before the joining date');
    if (employee.lastWorkingDay && input.toDay > employee.lastWorkingDay) throw new BadRequestException('That’s after the last working day');
    if (!byHr && input.fromDay < plusDays(today(), -31)) throw new BadRequestException('That’s more than a month ago: ask HR to enter it');
    const id = await this.db.transaction(async (tx) => {
      // One request at a time for a person, so two sent at once can't both fit the last day left.
      await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, employee.id)).for('update');
      const [clash] = await tx
        .select({ number: leaveRequests.number })
        .from(leaveRequests)
        .where(and(eq(leaveRequests.employeeId, employee.id), inArray(leaveRequests.state, ['pending', 'approved']), lte(leaveRequests.fromDay, input.toDay), gte(leaveRequests.toDay, input.fromDay)))
        .limit(1);
      if (clash) throw new ConflictException(`${clash.number} covers some of those days already`);
      if (!byHr && type.accrual !== 'none') {
        const left = await this.left(employee, type, taken, tx);
        if (left < 0) throw new BadRequestException(`That’s ${daysText(days)}, and you have ${daysText(round2(left + days))} of ${type.name.toLowerCase()} to use. Ask for fewer, or another type.`);
      }
      const [row] = await tx
        .insert(leaveRequests)
        .values({
          orgId: orgId(),
          number: await this.settings.nextNumber(tx, 'LVE', 'leaveCounter'),
          employeeId: employee.id,
          typeId: type.id,
          fromDay: input.fromDay,
          toDay: input.toDay,
          halfStart: input.halfStart,
          halfEnd: input.halfEnd,
          days,
          reason: input.reason ? seal(input.reason) : null,
          ...(byHr && { state: 'approved' as const, decidedById: user.id, decidedAt: new Date() }),
        })
        .returning();
      if (byHr) {
        await this.use(tx, row, taken, user);
        await logHr(tx, user, 'leave_entered', employee.id, { [type.name]: { from: null, to: `${row.number}, ${daysText(days)}` } });
      } else {
        const approver = await this.approver(employee);
        await this.notifications.notify(tx, { type: 'hr', kind: 'leave_requested', hrId: row.id, userIds: approver ? [approver.userId] : await hrPeople(this.db, user.id) });
      }
      return row.id;
    });
    return (await this.requests(eq(leaveRequests.id, id), true))[0];
  }

  async cancel(user: User, id: string) {
    const request = await this.request(id);
    const { employee, level } = await this.people.open(user, request.employeeId);
    if (level !== 'hr' && level !== 'self') throw new ForbiddenException('Only the employee and HR cancel leave');
    await this.db.transaction(async (tx) => {
      const row = await this.lock(tx, id);
      if (row.state !== 'pending' && row.state !== 'approved') throw new ConflictException('It’s over already');
      if (row.state === 'approved' && employee.userId === user.id && row.fromDay <= today()) throw new BadRequestException('It has started: ask HR to change it');
      await tx.update(leaveRequests).set({ state: 'cancelled', decidedAt: new Date(), decidedById: user.id }).where(eq(leaveRequests.id, id));
      if (row.state === 'approved') {
        // Given back in the years it was taken from.
        const used = await tx.select().from(leaveEntries).where(and(eq(leaveEntries.requestId, id), eq(leaveEntries.kind, 'used')));
        if (used.length) await tx.insert(leaveEntries).values(used.map((e) => ({ orgId: e.orgId, employeeId: e.employeeId, typeId: e.typeId, kind: 'returned' as const, days: -e.days, day: e.day, requestId: id, reason: 'Cancelled', actorName: user.name })));
      }
      if (employee.userId && employee.userId !== user.id) await this.notifications.notify(tx, { type: 'hr', kind: 'leave_decided', hrId: id, userIds: [employee.userId] });
    });
    return (await this.requests(eq(leaveRequests.id, id), true))[0];
  }

  private async count(employee: Employee, span: Span) {
    if (span.toDay < span.fromDay) throw new BadRequestException('The last day is before the first');
    if (Date.parse(span.toDay) - Date.parse(span.fromDay) > 366 * 86_400_000) throw new BadRequestException('That’s more than a year');
    const calendar = (await this.settings.calendars()).of(employee.calendarId);
    const taken = leaveDays(span, calendar);
    const free = [...calendar.holidays].filter(([d]) => d >= span.fromDay && d <= span.toDay).map(([day, name]) => ({ day, name }));
    return { taken, free, days: round2(taken.reduce((n, d) => n + d.days, 0)) };
  }

  /** What would be left of a type, in whichever leave year the days leave least. */
  private async left(employee: Employee, type: LeaveType, taken: { day: string; days: number }[], db: Pick<Db, 'select'> = this.db) {
    const { leaveYearStart: start } = await this.settings.get();
    const now = leaveYear(today(), start);
    const rest: number[] = [];
    let before = 0;
    for (const { day, days } of byLeaveYear(taken, start)) {
      const year = leaveYear(day, start);
      const b = (await this.balances(employee, year.to, db)).find((t) => t.typeId === type.id);
      // A year that hasn't begun has no credits yet: what it will have, on top of what's kept.
      const coming = day > now.to ? type.yearlyDays - Math.max(0, (b?.balance ?? 0) - type.carryForwardDays) : 0;
      before += days;
      rest.push(round2((b?.balance ?? 0) + coming - (b?.pending ?? 0) - before));
    }
    return Math.min(...rest);
  }

  private async use(tx: Tx, row: Request, taken: { day: string; days: number }[], actor: HrActor) {
    const { leaveYearStart } = await this.settings.get(tx);
    await tx.insert(leaveEntries).values(byLeaveYear(taken, leaveYearStart).map((y) => ({ orgId: row.orgId, employeeId: row.employeeId, typeId: row.typeId, kind: 'used' as const, days: -y.days, day: y.day, requestId: row.id, actorName: actor.name })));
  }

  // ---------------------------------------------------------------- deciding

  /**
   * Who decides someone's leave now: their manager; while that person is on leave, whoever stands in
   * for them; else the next one up. Null: HR does.
   */
  async approver(employee: Pick<Employee, 'id' | 'managerId'>): Promise<{ id: string; userId: string; name: string } | null> {
    const seen = new Set([employee.id]);
    for (let next = employee.managerId; next && !seen.has(next); ) {
      seen.add(next);
      const manager = await this.available(next);
      if (!manager) return null;
      if (manager.free) return { id: manager.id, userId: manager.userId!, name: manager.name };
      if (manager.standInId && manager.standInId !== employee.id) {
        const standIn = await this.available(manager.standInId);
        if (standIn?.free) return { id: standIn.id, userId: standIn.userId!, name: standIn.name };
      }
      next = manager.managerId;
    }
    return null;
  }

  private async available(id: string) {
    const [row] = await this.db
      .select({
        id: employees.id,
        name: employees.name,
        userId: employees.userId,
        managerId: employees.managerId,
        standInId: employees.standInId,
        here: sql<boolean>`${employees.status} <> 'left' and coalesce(${users.active}, false) and (${employees.joinedOn} is null or ${employees.joinedOn} <= ${today()})`,
        away: sql<boolean>`exists (select 1 from ${leaveRequests} r where r.employee_id = ${employees.id} and r.state = 'approved' and ${today()} between r.from_day and r.to_day)`,
      })
      .from(employees)
      .leftJoin(users, eq(users.id, employees.userId))
      .where(eq(employees.id, id));
    return row && { ...row, free: row.here && !row.away };
  }

  /** HR, anyone above them, and whoever is standing in. Never the person themselves. */
  async mayDecide(user: User, employee: Employee) {
    if (employee.userId === user.id) return false;
    if (this.access.isHr(user)) return true;
    if ((await this.approver(employee))?.userId === user.id) return true;
    const { level } = await this.people.open(user, employee.id).catch(() => ({ level: 'colleague' as const }));
    return level === 'manager';
  }

  async decide(user: User, id: string, { decision, note }: DecideLeaveDto) {
    if (decision === 'decline' && note.trim().length < 3) throw new BadRequestException('Say why you’re declining it');
    const request = await this.request(id);
    const [employee] = await this.db.select().from(employees).where(eq(employees.id, request.employeeId));
    if (!(await this.mayDecide(user, employee))) throw new ForbiddenException('This isn’t yours to decide');
    await this.db.transaction(async (tx) => {
      const row = await this.lock(tx, id);
      if (row.state !== 'pending') throw new ConflictException('It has been decided already');
      const state = decision === 'approve' ? 'approved' : 'declined';
      await tx
        .update(leaveRequests)
        .set({ state, note: note ? seal(note) : null, decidedById: user.id, decidedAt: new Date() })
        .where(eq(leaveRequests.id, id));
      if (state === 'approved') {
        const { taken, days } = await this.count(employee, row);
        // A holiday may have been added since it was asked for.
        if (days !== row.days) await tx.update(leaveRequests).set({ days }).where(eq(leaveRequests.id, id));
        if (taken.length) await this.use(tx, row, taken, user);
      }
      if (employee.userId) await this.notifications.notify(tx, { type: 'hr', kind: 'leave_decided', hrId: id, userIds: [employee.userId] });
    });
    return (await this.requests(eq(leaveRequests.id, id), this.access.isHr(user)))[0];
  }

  /** One request, as whoever decides it sees it. */
  async toDecide(user: User, id: string) {
    const row = await this.request(id);
    const [employee] = await this.db.select().from(employees).where(eq(employees.id, row.employeeId));
    if (!this.access.usesHr(user) || !(await this.mayDecide(user, employee))) throw new ForbiddenException('This isn’t yours to decide');
    const [request] = await this.requests(eq(leaveRequests.id, id), false);
    return { ...request, alsoAway: await this.alsoAway(request) };
  }

  /** For the emails about it. */
  async byId(id: string) {
    return (await this.requests(eq(leaveRequests.id, id), false)).at(0);
  }

  /** Requests of the people someone decides for; everyone's for HR. `yours` marks those waiting for them in particular. */
  async list(user: User, state: LeaveState) {
    const own = await this.people.own(user);
    const hr = this.access.isHr(user);
    const team = hr ? undefined : await this.people.teamOf(user);
    let scope: SQL | undefined;
    if (!hr) {
      const mine = team ? [team] : [];
      // Those of people I stand in for, while they're away.
      const covered = own && state === 'pending' ? await this.coveredBy(own.id) : [];
      scope = covered.length ? sql`(${sql.join([...mine, inArray(leaveRequests.id, covered)], sql` or `)})` : (mine[0] ?? sql`false`);
    }
    const rows = await this.requests(and(eq(leaveRequests.state, state), scope, own ? ne(leaveRequests.employeeId, own.id) : undefined), hr);
    if (state !== 'pending') return rows.map((r) => ({ ...r, yours: false }));
    return Promise.all(
      rows.map(async (r) => {
        const approver = await this.approver({ id: r.employee.id, managerId: r.managerId });
        return { ...r, yours: approver ? approver.userId === user.id : hr, approver: approver?.name ?? 'HR', alsoAway: await this.alsoAway(r) };
      }),
    );
  }

  private async coveredBy(employeeId: string) {
    const rows = await this.db
      .select({ id: leaveRequests.id, employeeId: employees.id, managerId: employees.managerId })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .where(and(inOrg(leaveRequests.orgId), eq(leaveRequests.state, 'pending'), ne(employees.id, employeeId)));
    const found = await Promise.all(rows.map(async (r) => ((await this.approver({ id: r.employeeId, managerId: r.managerId }))?.id === employeeId ? r.id : null)));
    return found.filter((id): id is string => !!id);
  }

  /** Who else under the same manager is away then, as a warning. */
  private async alsoAway(r: { id: string; managerId: string | null; fromDay: string; toDay: string }) {
    if (!r.managerId) return [];
    const rows = await this.db
      .selectDistinct({ name: employees.name })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .where(and(eq(employees.managerId, r.managerId), eq(leaveRequests.state, 'approved'), ne(leaveRequests.id, r.id), lte(leaveRequests.fromDay, r.toDay), gte(leaveRequests.toDay, r.fromDay)));
    return rows.map((x) => x.name);
  }

  async standIn(user: User, ref: string | null) {
    const own = await this.self(user);
    let standInId: string | null = null;
    if (ref) {
      const { employee } = await this.people.open(user, ref);
      if (employee.id === own.id) throw new BadRequestException('Choose someone else');
      if (!employee.userId) throw new BadRequestException('They have no account to decide with');
      standInId = employee.id;
    }
    await this.db.update(employees).set({ standInId }).where(eq(employees.id, own.id));
    return this.mine(user);
  }

  // ---------------------------------------------------------------- calendar and report

  /** Who is away: for HR everyone, for managers their team, and always oneself. */
  async calendar(user: User, { from, to }: { from: string; to: string }) {
    const own = await this.people.own(user);
    const hr = this.access.isHr(user);
    const team = await this.people.teamOf(user);
    const mine = own ? eq(employees.id, own.id) : undefined;
    const scope = hr ? undefined : team && mine ? sql`(${mine} or ${team})` : (mine ?? sql`false`);
    const rows = await this.db
      .select({ id: leaveRequests.id, employee: { number: employees.number, name: employees.name }, type: leaveTypes.name, fromDay: leaveRequests.fromDay, toDay: leaveRequests.toDay, halfStart: leaveRequests.halfStart, halfEnd: leaveRequests.halfEnd, state: leaveRequests.state })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.typeId))
      .where(and(inOrg(leaveRequests.orgId), inArray(leaveRequests.state, ['pending', 'approved']), lte(leaveRequests.fromDay, to), gte(leaveRequests.toDay, from), scope))
      .orderBy(asc(leaveRequests.fromDay), asc(employees.name));
    const { all, of } = await this.settings.calendars();
    const [me] = own ? await this.db.select({ calendarId: employees.calendarId }).from(employees).where(eq(employees.id, own.id)) : [];
    const calendar = of(me?.calendarId ?? null);
    return {
      leave: rows,
      workingDays: calendar.workingHours.map((h) => h.day),
      holidays: (hr ? all : [calendar]).flatMap((c) => [...c.holidays].filter(([d]) => d >= from && d <= to).map(([day, name]) => ({ day, name, calendar: c.name }))),
    };
  }

  /** What everyone was given, took and has left in a leave year. */
  async report(year?: number) {
    const { leaveYearStart: start } = await this.settings.get();
    const { from, to } = leaveYear(year ? `${year}-${String(start).padStart(2, '0')}-01` : today(), start);
    const sum = (where: SQL) => sql<number>`coalesce(sum(${leaveEntries.days}) filter (where ${where}), 0)::float`;
    const rows = await this.db
      .select({
        number: employees.number,
        name: employees.name,
        type: leaveTypes.name,
        paid: leaveTypes.paid,
        brought: sum(sql`${leaveEntries.day} < ${from} or ${leaveEntries.kind} in ('opening', 'lapsed')`),
        credited: sum(sql`${leaveEntries.day} >= ${from} and ${leaveEntries.kind} in ('accrued', 'adjusted')`),
        used: sql<number>`(-1 * coalesce(sum(${leaveEntries.days}) filter (where ${leaveEntries.day} >= ${from} and ${leaveEntries.kind} in ('used', 'returned')), 0))::float`,
        balance: sql<number>`sum(${leaveEntries.days})::float`,
        counted: sql<boolean>`${leaveTypes.accrual} <> 'none'`,
      })
      .from(leaveEntries)
      .innerJoin(employees, eq(employees.id, leaveEntries.employeeId))
      .innerJoin(leaveTypes, eq(leaveTypes.id, leaveEntries.typeId))
      .where(and(inOrg(leaveEntries.orgId), lte(leaveEntries.day, to)))
      .groupBy(employees.id, leaveTypes.id)
      .orderBy(asc(employees.name), asc(leaveTypes.name));
    return { from, to, rows: rows.map(({ counted, ...r }) => ({ ...r, balance: counted ? r.balance : null })) };
  }

  /** Days of unpaid leave each person took between two days, by their own calendar. */
  async unpaidDays(from: string, to: string) {
    const [rows, { of }] = await Promise.all([
      this.db
        .select({ employeeId: leaveRequests.employeeId, calendarId: employees.calendarId, fromDay: leaveRequests.fromDay, toDay: leaveRequests.toDay, halfStart: leaveRequests.halfStart, halfEnd: leaveRequests.halfEnd })
        .from(leaveRequests)
        .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.typeId))
        .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
        .where(and(inOrg(leaveRequests.orgId), eq(leaveRequests.state, 'approved'), eq(leaveTypes.paid, false), lte(leaveRequests.fromDay, to), gte(leaveRequests.toDay, from))),
      this.settings.calendars(),
    ]);
    const by = new Map<string, number>();
    for (const r of rows) for (const d of leaveDays(r, of(r.calendarId))) if (d.day >= from && d.day <= to) by.set(r.employeeId, round2((by.get(r.employeeId) ?? 0) + d.days));
    return by;
  }

  /** What people had before FlowDesk: `employee, leave_type, days`. All or none, and once for each. */
  async importOpening(user: User, csv: string, dryRun: boolean) {
    const [header = [], ...lines] = parseCsv(csv);
    const columns = header.map((h) => h.trim().toLowerCase());
    const at = (row: string[], name: string) => (row[columns.indexOf(name)] ?? '').trim();
    const problems: { line: number; name: string; message: string }[] = [];
    const missing = ['employee', 'leave_type', 'days'].filter((c) => !columns.includes(c));
    if (missing.length) return { ok: false, problems: [{ line: 1, name: '', message: `The header row needs ${missing.join(', ')}` }], added: 0 };
    if (lines.length > 5000) return { ok: false, problems: [{ line: 1, name: '', message: 'At most 5,000 rows at a time' }], added: 0 };
    const [everyone, types, opened] = await Promise.all([
      this.db.select({ id: employees.id, number: employees.number, workEmail: employees.workEmail, userId: employees.userId }).from(employees).where(inOrg(employees.orgId)),
      this.types(),
      this.db.select({ employeeId: leaveEntries.employeeId, typeId: leaveEntries.typeId }).from(leaveEntries).where(and(inOrg(leaveEntries.orgId), eq(leaveEntries.key, 'opening'))),
    ]);
    const taken = new Set(opened.map((o) => `${o.employeeId}:${o.typeId}`));
    const rows: (typeof leaveEntries.$inferInsert)[] = [];
    lines.forEach((row, i) => {
      if (row.every((c) => !c.trim())) return;
      const who = at(row, 'employee');
      const bad = (message: string) => problems.push({ line: i + 2, name: who, message });
      const employee = everyone.find((e) => e.number === who.toUpperCase() || (!!who && e.workEmail === who.toLowerCase()));
      const type = types.find((t) => t.name.toLowerCase() === at(row, 'leave_type').toLowerCase());
      const days = Number(at(row, 'days'));
      if (!employee) return bad('Nobody has that employee number or work email');
      if (employee.userId === user.id) return bad(OWN_ROW);
      if (!type || type.accrual === 'none') return bad('No leave type with a balance has that name');
      if (!at(row, 'days') || !Number.isFinite(days) || Math.abs(days) > 366) return bad('days should be a number');
      if (taken.has(`${employee.id}:${type.id}`)) return bad(`They have an opening balance of ${type.name.toLowerCase()} already`);
      taken.add(`${employee.id}:${type.id}`);
      rows.push({ orgId: orgId(), employeeId: employee.id, typeId: type.id, kind: 'opening', days: round2(days), day: today(), key: 'opening', reason: 'Balance before FlowDesk', actorName: user.name });
    });
    if (problems.length) return { ok: false, problems, added: 0 };
    if (!dryRun && rows.length)
      await this.db.transaction(async (tx) => {
        for (let i = 0; i < rows.length; i += 500) await tx.insert(leaveEntries).values(rows.slice(i, i + 500));
        await logHr(tx, user, 'leave_opening_imported', null, { entries: { from: null, to: rows.length } });
        const names = new Map(types.map((t) => [t.id, t.name]));
        await logHrEach(tx, user, 'leave_opening_imported', new Map([...byEmployee(rows)].map(([id, own]) => [id, Object.fromEntries(own.map((r) => [names.get(r.typeId)!, { from: null, to: r.days }]))])));
      });
    return { ok: true, problems, added: rows.length };
  }

  // ---------------------------------------------------------------- reminders

  /** Asks again, once, about requests that have waited three days, or start tomorrow. */
  async remind(day = today()) {
    const rows = await this.db
      .select({ id: leaveRequests.id, employeeId: employees.id, managerId: employees.managerId, userId: employees.userId })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .where(and(inOrg(leaveRequests.orgId), eq(leaveRequests.state, 'pending'), isNull(leaveRequests.remindedAt), sql`(${leaveRequests.createdAt} < ${`${plusDays(day, -2)}T00:00:00Z`}::timestamptz or (${leaveRequests.fromDay} <= ${plusDays(day, 1)} and ${leaveRequests.createdAt} < ${`${day}T00:00:00Z`}::timestamptz))`));
    for (const r of rows) {
      const approver = await this.approver({ id: r.employeeId, managerId: r.managerId });
      const userIds = approver ? [approver.userId] : await hrPeople(this.db, r.userId);
      await this.db.transaction(async (tx) => {
        const [mine] = await tx.update(leaveRequests).set({ remindedAt: new Date() }).where(and(eq(leaveRequests.id, r.id), isNull(leaveRequests.remindedAt))).returning({ id: leaveRequests.id });
        if (mine) await this.notifications.notify(tx, { type: 'hr', kind: 'leave_reminder', hrId: r.id, userIds });
      });
    }
    return rows.length;
  }

  // ---------------------------------------------------------------- shared

  private async whose(user: User, ref?: string) {
    if (!ref) return this.self(user);
    const { employee, level } = await this.people.open(user, ref);
    if (level !== 'hr' && level !== 'self') throw new ForbiddenException('Only HR enters leave for someone else');
    if (employee.status === 'left') throw new BadRequestException('They have left');
    return employee;
  }

  private async self(user: User) {
    const own = await this.people.own(user);
    if (!own || own.status === 'left') throw new BadRequestException('Your account isn’t linked to an employee record: ask HR');
    const [employee] = await this.db.select().from(employees).where(eq(employees.id, own.id));
    return employee;
  }

  private async type(id: string) {
    const [type] = await this.db.select().from(leaveTypes).where(and(eq(leaveTypes.id, id), inOrg(leaveTypes.orgId)));
    if (!type) throw new BadRequestException('No such leave type');
    return type;
  }

  private async request(id: string) {
    const [row] = await this.db.select().from(leaveRequests).where(and(eq(leaveRequests.id, id), inOrg(leaveRequests.orgId)));
    if (!row) throw new NotFoundException('No such request');
    return row;
  }

  private async lock(tx: Tx, id: string) {
    const [row] = await tx.select().from(leaveRequests).where(eq(leaveRequests.id, id)).for('update');
    return row;
  }

  private async requests(where: SQL | undefined, full: boolean) {
    const rows = await this.db
      .select({ row: leaveRequests, employee: { id: employees.id, number: employees.number, name: employees.name }, managerId: employees.managerId, type: leaveTypes.name, decidedBy: users.name })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.typeId))
      .leftJoin(users, eq(users.id, leaveRequests.decidedById))
      .where(and(inOrg(leaveRequests.orgId), where))
      .orderBy(desc(leaveRequests.fromDay), desc(leaveRequests.createdAt))
      .limit(300);
    return rows.map(({ row: { reason, note, orgId: _org, decidedById: _by, remindedAt: _at, employeeId: _e, ...r }, ...rest }) => ({
      ...r,
      ...rest,
      ...(full && { reason: reason ? unseal<string>(reason) : '', note: note ? unseal<string>(note) : '' }),
    }));
  }
}
