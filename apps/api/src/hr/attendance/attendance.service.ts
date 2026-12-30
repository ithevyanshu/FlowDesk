import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gte, inArray, lte, ne, sql, type SQL } from 'drizzle-orm';
import { AccessService } from '../../access/access.service.js';
import { dayIn } from '../../crm/days.js';
import type { Db } from '../../database/db.js';
import { attendanceCorrections, attendanceDays as records, employees, leaveRequests, leaveTypes } from '../../database/schema.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { inOrg, orgId } from '../../tenancy/tenant.js';
import type { User } from '../../users/user.js';
import { csvRows, isDay, OWN_ROW, type CsvResult } from '../csv.js';
import { EmployeesService, type Employee } from '../employees.service.js';
import { byEmployee, hrPeople, logHr, logHrEach, type Tx } from '../hr-people.service.js';
import { HrSettingsService } from '../hr-settings.service.js';
import { leaveDays, plusDays } from '../leave/leave-days.js';
import { LeaveService } from '../leave/leave.service.js';
import { seal, unseal } from '../private-details.js';
import { attendanceDays, clockOf, shiftOf, summarise, type DayRow } from './attendance-days.js';
import type { AskCorrectionDto, DecideCorrectionDto, SetDayDto } from './attendance.schemas.js';

const today = () => dayIn(new Date());
/** An open day can be closed the morning after, for a night shift. */
const LONGEST_SHIFT = 16 * 3_600_000;
export const monthOf = (month = today().slice(0, 7)) => ({ from: `${month}-01`, to: plusDays(`${plusDays(`${month}-28`, 4).slice(0, 7)}-01`, -1), month });

/**
 * When people came in and left. Seen by the person, everyone above them and HR; nobody else. It keeps
 * two times a day and nothing about where from.
 */
@Injectable()
export class AttendanceService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly people: EmployeesService,
    private readonly settings: HrSettingsService,
    private readonly leave: LeaveService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- reading

  async mine(user: User, month?: string) {
    const settings = await this.settings.get();
    if (!settings.attendanceSince) return { on: false as const };
    const employee = await this.self(user);
    const range = monthOf(month);
    const [{ days, summary }] = await this.days([employee], range.from, range.to);
    const now = await this.open(employee.id);
    const [done] = await this.db.select().from(records).where(and(eq(records.employeeId, employee.id), eq(records.day, today())));
    const corrections = await this.corrections(eq(attendanceCorrections.employeeId, employee.id));
    return {
      on: true as const,
      month: range.month,
      selfCheckIn: settings.selfCheckIn,
      /** What the button offers: come in, leave, or nothing more today. */
      next: now ? ('out' as const) : done ? null : ('in' as const),
      since: clockOf(now?.checkIn ?? done?.checkIn),
      until: clockOf(done?.checkOut),
      days,
      summary,
      corrections: corrections.slice(0, 50),
    };
  }

  async ofEmployee(user: User, ref: string, month?: string) {
    const { employee, level } = await this.people.open(user, ref);
    if (level === 'colleague') throw new ForbiddenException('Only the employee, their managers and HR see this');
    const range = monthOf(month);
    const [{ days, summary }] = await this.days([employee], range.from, range.to);
    return { on: !!(await this.settings.get()).attendanceSince, month: range.month, days, summary };
  }

  /** Each person's month: everyone's for HR, their team's for a manager. */
  async summary(user: User, month?: string) {
    const range = monthOf(month);
    const team = this.access.isHr(user) ? undefined : ((await this.people.teamOf(user)) ?? sql`false`);
    return { month: range.month, on: !!(await this.settings.get()).attendanceSince, people: await this.everyone(range.from, range.to, team) };
  }

  /** Also what payroll reads: anyone who worked here for part of the time. */
  async everyone(from: string, to: string, where?: SQL) {
    const staff = await this.db
      .select()
      .from(employees)
      .where(and(inOrg(employees.orgId), where, sql`(${employees.joinedOn} is null or ${employees.joinedOn} <= ${to})`, sql`(${employees.status} <> 'left' or ${employees.lastWorkingDay} >= ${from})`))
      .orderBy(asc(employees.name));
    return (await this.days(staff, from, to)).map(({ employee, summary }) => ({ id: employee.id, number: employee.number, name: employee.name, ...summary }));
  }

  private async days(staff: Employee[], from: string, to: string): Promise<{ employee: Employee; days: DayRow[]; summary: ReturnType<typeof summarise> }[]> {
    if (!staff.length) return [];
    const settings = await this.settings.get();
    const ids = staff.map((e) => e.id);
    const [kept, away, { of }] = await Promise.all([
      this.db.select().from(records).where(and(inArray(records.employeeId, ids), gte(records.day, from), lte(records.day, to))),
      this.db
        .select({ employeeId: leaveRequests.employeeId, fromDay: leaveRequests.fromDay, toDay: leaveRequests.toDay, halfStart: leaveRequests.halfStart, halfEnd: leaveRequests.halfEnd, type: leaveTypes.name })
        .from(leaveRequests)
        .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.typeId))
        .where(and(inArray(leaveRequests.employeeId, ids), eq(leaveRequests.state, 'approved'), lte(leaveRequests.fromDay, to), gte(leaveRequests.toDay, from))),
      this.settings.calendars(),
    ]);
    const mineOf = <T extends { employeeId: string }>(rows: T[]) => {
      const by = new Map<string, T[]>();
      for (const r of rows) by.set(r.employeeId, [...(by.get(r.employeeId) ?? []), r]);
      return by;
    };
    const [keptBy, awayBy] = [mineOf(kept), mineOf(away)];
    return staff.map((employee) => {
      const calendar = of(employee.calendarId);
      const leave = new Map((awayBy.get(employee.id) ?? []).flatMap((l) => leaveDays(l, calendar).map((d) => [d.day, { days: d.days, type: l.type }] as const)));
      const days = attendanceDays({ from, to, today: today(), joinedOn: employee.joinedOn, lastWorkingDay: employee.lastWorkingDay, since: settings.attendanceSince ?? '9999-12-31', calendar, records: new Map((keptBy.get(employee.id) ?? []).map((r) => [r.day, r])), leave, rules: settings });
      return { employee, days, summary: summarise(days) };
    });
  }

  // ---------------------------------------------------------------- coming in and leaving

  async check(user: User, action: 'in' | 'out') {
    const settings = await this.settings.get();
    if (!settings.attendanceSince) throw new BadRequestException('Attendance isn’t kept here');
    if (!settings.selfCheckIn) throw new BadRequestException('Attendance comes from somewhere else here, so there’s nothing to press');
    const employee = await this.self(user);
    const now = new Date();
    if (action === 'in') {
      if (await this.open(employee.id)) throw new ConflictException('You’ve checked in already');
      const made = await this.db.insert(records).values({ orgId: orgId(), employeeId: employee.id, day: today(), checkIn: now, source: 'self' }).onConflictDoNothing().returning({ id: records.id });
      if (!made.length) throw new ConflictException('You’ve checked out for today. If that was too early, ask for a correction.');
    } else {
      const open = await this.open(employee.id);
      if (!open) throw new ConflictException('You haven’t checked in');
      await this.db.update(records).set({ checkOut: now }).where(eq(records.id, open.id));
    }
    return this.mine(user);
  }

  private async open(employeeId: string) {
    const [row] = await this.db
      .select()
      .from(records)
      .where(and(eq(records.employeeId, employeeId), sql`${records.checkOut} is null`, gte(records.checkIn, new Date(Date.now() - LONGEST_SHIFT))))
      .orderBy(desc(records.checkIn))
      .limit(1);
    return row;
  }

  /** HR puts a day right, for anyone but themselves. */
  async setDay(user: User, ref: string, day: string, { checkIn, checkOut }: SetDayDto) {
    const { employee } = await this.people.open(user, ref);
    if (employee.userId === user.id) throw new ForbiddenException('Ask for a correction: someone else in HR decides it');
    if (day > today()) throw new BadRequestException('That day hasn’t come yet');
    await this.db.transaction(async (tx) => {
      if (checkIn) await this.keep(tx, employee.id, day, shiftOf(day, checkIn, checkOut), 'hr');
      else await tx.delete(records).where(and(eq(records.employeeId, employee.id), eq(records.day, day)));
      await logHr(tx, user, 'attendance_set', employee.id, { [day]: { from: null, to: checkIn ? `${checkIn} to ${checkOut ?? '?'}` : null } });
    });
    return this.ofEmployee(user, employee.id, day.slice(0, 7));
  }

  private async keep(tx: Tx, employeeId: string, day: string, times: { checkIn: Date; checkOut: Date | null }, source: string) {
    if (times.checkIn > new Date() || (times.checkOut && times.checkOut > new Date())) throw new BadRequestException('That time hasn’t come yet');
    await tx.insert(records).values({ orgId: orgId(), employeeId, day, ...times, source }).onConflictDoUpdate({ target: [records.employeeId, records.day], set: { ...times, source, updatedAt: new Date() } });
  }

  // ---------------------------------------------------------------- corrections

  async ask(user: User, input: AskCorrectionDto) {
    const employee = await this.self(user);
    if (!(await this.settings.get()).attendanceSince) throw new BadRequestException('Attendance isn’t kept here');
    if (input.day > today()) throw new BadRequestException('That day hasn’t come yet');
    if (input.day < plusDays(today(), -62)) throw new BadRequestException('That’s more than two months ago: ask HR to change it');
    const times = shiftOf(input.day, input.checkIn, input.checkOut);
    if (times.checkOut! > new Date()) throw new BadRequestException('That time hasn’t come yet');
    const approver = await this.leave.approver(employee);
    const userIds = approver ? [approver.userId] : await hrPeople(this.db, user.id);
    await this.db.transaction(async (tx) => {
      await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, employee.id)).for('update');
      const [waiting] = await tx.select({ id: attendanceCorrections.id }).from(attendanceCorrections).where(and(eq(attendanceCorrections.employeeId, employee.id), eq(attendanceCorrections.day, input.day), eq(attendanceCorrections.state, 'pending')));
      if (waiting) throw new ConflictException('You’ve asked about that day already');
      const [row] = await tx.insert(attendanceCorrections).values({ orgId: orgId(), employeeId: employee.id, day: input.day, checkIn: times.checkIn, checkOut: times.checkOut!, reason: seal(input.reason) }).returning({ id: attendanceCorrections.id });
      if (userIds.length) await this.notifications.notify(tx, { type: 'hr', kind: 'attendance_asked', hrId: row.id, userIds });
    });
    return this.mine(user, input.day.slice(0, 7));
  }

  /** Those waiting for this person, and for HR everyone's. */
  async toDecide(user: User) {
    const own = await this.people.own(user);
    const hr = this.access.isHr(user);
    const rows = await this.corrections(and(inOrg(attendanceCorrections.orgId), eq(attendanceCorrections.state, 'pending'), own ? ne(attendanceCorrections.employeeId, own.id) : undefined));
    const list = await Promise.all(
      rows.map(async (r) => {
        const approver = await this.leave.approver({ id: r.employee.id, managerId: r.managerId });
        return { ...r, yours: approver ? approver.userId === user.id : hr };
      }),
    );
    const team = await this.people.teamOf(user);
    const below = !hr && team ? new Set((await this.db.select({ id: employees.id }).from(employees).where(team)).map((e) => e.id)) : new Set<string>();
    return list.filter((r) => hr || r.yours || below.has(r.employee.id));
  }

  async decide(user: User, id: string, { decision, note }: DecideCorrectionDto) {
    if (decision === 'decline' && note.length < 3) throw new BadRequestException('Say why you’re declining it');
    const [found] = await this.db.select().from(attendanceCorrections).where(and(eq(attendanceCorrections.id, id), inOrg(attendanceCorrections.orgId)));
    if (!found) throw new NotFoundException('No such correction');
    const [employee] = await this.db.select().from(employees).where(eq(employees.id, found.employeeId));
    if (!(await this.leave.mayDecide(user, employee))) throw new ForbiddenException('This isn’t yours to decide');
    await this.db.transaction(async (tx) => {
      const state = decision === 'approve' ? ('approved' as const) : ('declined' as const);
      const [row] = await tx
        .update(attendanceCorrections)
        .set({ state, note, decidedByName: user.name, decidedAt: new Date() })
        .where(and(eq(attendanceCorrections.id, id), eq(attendanceCorrections.state, 'pending')))
        .returning();
      if (!row) throw new ConflictException('It has been decided already');
      if (state === 'approved') await this.keep(tx, row.employeeId, row.day, row, 'correction');
      if (employee.userId) await this.notifications.notify(tx, { type: 'hr', kind: 'attendance_decided', hrId: id, userIds: [employee.userId] });
    });
    return this.toDecide(user);
  }

  async byId(id: string) {
    return (await this.corrections(and(eq(attendanceCorrections.id, id), inOrg(attendanceCorrections.orgId)))).at(0);
  }

  private async corrections(where: SQL | undefined) {
    const rows = await this.db
      .select({ id: attendanceCorrections.id, day: attendanceCorrections.day, checkIn: attendanceCorrections.checkIn, checkOut: attendanceCorrections.checkOut, reason: attendanceCorrections.reason, state: attendanceCorrections.state, note: attendanceCorrections.note, decidedBy: attendanceCorrections.decidedByName, createdAt: attendanceCorrections.createdAt, employee: { id: employees.id, number: employees.number, name: employees.name }, managerId: employees.managerId })
      .from(attendanceCorrections)
      .innerJoin(employees, eq(employees.id, attendanceCorrections.employeeId))
      .where(where)
      .orderBy(desc(attendanceCorrections.day))
      .limit(500);
    return rows.map((r) => ({ ...r, checkIn: clockOf(r.checkIn)!, checkOut: clockOf(r.checkOut)!, reason: unseal<string>(r.reason) }));
  }

  // ---------------------------------------------------------------- from a file

  /** What a door or fingerprint system exports: `employee, day, in, out`. Replaces those days. All or none. */
  async import(user: User, csv: string, dryRun: boolean): Promise<CsvResult> {
    const { rows, problems } = csvRows(csv, ['employee', 'day', 'in', 'out'], 20_000);
    if (problems.length) return { ok: false, problems, added: 0 };
    const everyone = await this.db.select({ id: employees.id, number: employees.number, workEmail: employees.workEmail, userId: employees.userId }).from(employees).where(inOrg(employees.orgId));
    const byKey = new Map(everyone.flatMap((e) => [[e.number, e], ...(e.workEmail ? [[e.workEmail, e] as const] : [])] as const));
    const seen = new Set<string>();
    const values: (typeof records.$inferInsert)[] = [];
    const now = new Date();
    for (const { line, at } of rows) {
      const who = at('employee');
      const bad = (message: string) => problems.push({ line, name: who, message });
      const employee = byKey.get(who.toUpperCase()) ?? byKey.get(who.toLowerCase());
      const [day, start, end] = [at('day'), at('in').padStart(5, '0'), at('out') && at('out').padStart(5, '0')];
      const time = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (!employee) bad('Nobody has that employee number or work email');
      else if (employee.userId === user.id) bad(OWN_ROW);
      else if (!isDay(day)) bad('day should look like 2026-12-31');
      else if (!time.test(start) || (end && !time.test(end))) bad('in and out should look like 09:30');
      else if (seen.has(`${employee.id}:${day}`)) bad('That person and day are in the file twice');
      else {
        seen.add(`${employee.id}:${day}`);
        const times = shiftOf(day, start, end || null);
        if (times.checkIn > now || (times.checkOut && times.checkOut > now)) bad('That time hasn’t come yet');
        else values.push({ orgId: orgId(), employeeId: employee.id, day, ...times, source: 'import' });
      }
      if (problems.length >= 100) break;
    }
    if (problems.length) return { ok: false, problems, added: 0 };
    if (!dryRun && values.length)
      await this.db.transaction(async (tx) => {
        for (let i = 0; i < values.length; i += 500)
          await tx
            .insert(records)
            .values(values.slice(i, i + 500))
            .onConflictDoUpdate({ target: [records.employeeId, records.day], set: { checkIn: sql`excluded.check_in`, checkOut: sql`excluded.check_out`, source: 'import', updatedAt: now } });
        await logHr(tx, user, 'attendance_imported', null, { days: { from: null, to: values.length } });
        const lines = [...byEmployee(values)].map(([id, own]) => {
          const days = own.map((v) => v.day).sort();
          return [id, { days: { from: null, to: own.length }, period: { from: null, to: `${days[0]} to ${days.at(-1)}` } }] as const;
        });
        await logHrEach(tx, user, 'attendance_imported', new Map(lines));
      });
    return { ok: true, problems, added: values.length };
  }

  private async self(user: User) {
    const own = await this.people.own(user);
    if (!own || own.status === 'left') throw new BadRequestException('HR hasn’t linked an employee record to your account yet');
    const [employee] = await this.db.select().from(employees).where(eq(employees.id, own.id));
    return employee;
  }
}
