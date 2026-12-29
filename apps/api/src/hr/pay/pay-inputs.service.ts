import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../database/db.js';
import { departments, employeePrivate, employees, hrDocuments, hrLog } from '../../database/schema.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { inOrg } from '../../tenancy/tenant.js';
import { TIME_ZONE } from '../../crm/days.js';
import type { User } from '../../users/user.js';
import { AttendanceService, monthOf } from '../attendance/attendance.service.js';
import { DocumentsService, type UploadedFile } from '../documents/documents.service.js';
import { logHr } from '../hr-people.service.js';
import { HrSettingsService } from '../hr-settings.service.js';
import { eachDay } from '../leave/leave-days.js';
import { LeaveService } from '../leave/leave.service.js';
import { unseal, type PrivateDetails } from '../private-details.js';

/** Changes payroll has to hear about, and what it calls them. */
const TOLD: Record<string, string> = { name: 'name', departmentId: 'department', jobTitle: 'job title', type: 'employment type', location: 'location', joinedOn: 'joining date', lastWorkingDay: 'last working day' };
const PRIVATE_TOLD: Record<string, string> = { bankHolder: 'bank account', bankName: 'bank account', bankAccount: 'bank account', bankIfsc: 'bank account', pan: 'PAN', uan: 'UAN' };
export const monthText = (month: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

export interface PayInput {
  id: string;
  number: string;
  name: string;
  jobTitle: string;
  department: string | null;
  type: string;
  joinedOn: string | null;
  lastWorkingDay: string | null;
  joiner: boolean;
  leaver: boolean;
  /** Days of the month they were employed, weekends included. */
  daysEmployed: number;
  unpaidLeave: number;
  absent: number;
  daysToPay: number;
  /** What changed in the month, by name and never by value. */
  changes: string[];
}

/** What a payroll provider needs to know about a month, and the payslips that come back. HR only. */
@Injectable()
export class PayInputsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly settings: HrSettingsService,
    private readonly leave: LeaveService,
    private readonly attendance: AttendanceService,
    private readonly documents: DocumentsService,
    private readonly notifications: NotificationsService,
  ) {}

  async month(given?: string): Promise<{ month: string; days: number; absencesUnpaid: boolean; people: PayInput[] }> {
    const { month, from, to } = monthOf(given);
    const { absencesUnpaid } = await this.settings.get();
    const staff = await this.db
      .select({ id: employees.id, number: employees.number, name: employees.name, jobTitle: employees.jobTitle, department: departments.name, type: employees.type, joinedOn: employees.joinedOn, lastWorkingDay: employees.lastWorkingDay })
      .from(employees)
      .leftJoin(departments, eq(departments.id, employees.departmentId))
      .where(and(inOrg(employees.orgId), sql`(${employees.joinedOn} is null or ${employees.joinedOn} <= ${to})`, sql`(${employees.status} <> 'left' or ${employees.lastWorkingDay} >= ${from})`))
      .orderBy(asc(employees.number));
    const [unpaid, attended, changes] = await Promise.all([this.leave.unpaidDays(from, to), this.attendance.everyone(from, to), this.changes(from, to)]);
    const absences = new Map(attended.map((a) => [a.id, a.absent]));
    const days = Number(to.slice(8));
    return {
      month,
      days,
      absencesUnpaid,
      people: staff.map((e) => {
        const first = e.joinedOn && e.joinedOn > from ? e.joinedOn : from;
        const last = e.lastWorkingDay && e.lastWorkingDay < to ? e.lastWorkingDay : to;
        const daysEmployed = first <= last ? [...eachDay(first, last)].length : 0;
        const unpaidLeave = unpaid.get(e.id) ?? 0;
        const absent = absences.get(e.id) ?? 0;
        return {
          ...e,
          joiner: !!e.joinedOn && e.joinedOn >= from,
          leaver: !!e.lastWorkingDay && e.lastWorkingDay <= to,
          daysEmployed,
          unpaidLeave,
          absent,
          daysToPay: Math.max(0, daysEmployed - unpaidLeave - (absencesUnpaid ? absent : 0)),
          changes: changes.get(e.id) ?? [],
        };
      }),
    };
  }

  private async changes(from: string, to: string) {
    const rows = await this.db
      .select({ employeeId: hrLog.employeeId, action: hrLog.action, changes: hrLog.changes })
      .from(hrLog)
      .where(and(inOrg(hrLog.orgId), inArray(hrLog.action, ['updated', 'private_changed']), sql`(${hrLog.createdAt} at time zone ${TIME_ZONE})::date between ${from} and ${to}`));
    const by = new Map<string, string[]>();
    for (const r of rows) {
      if (!r.employeeId) continue;
      const names = Object.keys(r.changes).flatMap((k) => (r.action === 'updated' ? TOLD[k] : PRIVATE_TOLD[k]) ?? []);
      by.set(r.employeeId, [...new Set([...(by.get(r.employeeId) ?? []), ...names])]);
    }
    return by;
  }

  /** The file, with bank account, PAN and UAN when asked: each person's history then says who took theirs. */
  async file(user: User, given: string | undefined, withPrivate: boolean) {
    const { month, people } = await this.month(given);
    const rows = people.map((p) => ({ ...p, joiner: p.joiner ? 'yes' : '', leaver: p.leaver ? 'yes' : '', changes: p.changes.join('; ') }));
    const kept = withPrivate && people.length ? await this.db.select().from(employeePrivate).where(inArray(employeePrivate.employeeId, people.map((p) => p.id))) : [];
    const details = new Map(kept.map((k) => [k.employeeId, unseal<PrivateDetails>(k.data)]));
    await this.db.transaction(async (tx) => {
      await logHr(tx, user, 'payroll_exported', null, { month: { from: null, to: month } });
      for (const id of details.keys()) await logHr(tx, user, 'private_opened', id);
    });
    return { month, rows: rows.map((r) => ({ ...r, ...(({ pan, uan, bankHolder, bankName, bankAccount, bankIfsc } = {} as PrivateDetails) => ({ pan, uan, bankHolder, bankName, bankAccount, bankIfsc }))(details.get(r.id)) })) };
  }

  // ---------------------------------------------------------------- payslips from the provider

  /** One file each, with the employee number in its name. All or none; a second one for a month replaces the first. */
  async addPayslips(user: User, month: string, files: UploadedFile[]) {
    if (!files.length) throw new BadRequestException('Choose the payslips');
    const everyone = await this.db.select({ id: employees.id, number: employees.number, userId: employees.userId }).from(employees).where(inOrg(employees.orgId));
    const byNumber = new Map(everyone.map((e) => [e.number, e]));
    const problems: string[] = [];
    const matched = new Map<string, { employee: (typeof everyone)[number]; file: UploadedFile }>();
    for (const file of files) {
      const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const numbers = [...new Set(name.toUpperCase().match(/EMP\d{7,}/g) ?? [])];
      const employee = numbers.length === 1 ? byNumber.get(numbers[0]) : undefined;
      if (!employee) problems.push(`${name}: ${numbers.length === 1 ? 'nobody has that number' : 'put one employee number in the name, such as EMP0001001.pdf'}`);
      else if (matched.has(employee.id)) problems.push(`${name}: a second file for ${employee.number}`);
      else if (!file.buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) problems.push(`${name}: not a PDF`);
      else matched.set(employee.id, { employee, file });
    }
    if (problems.length) throw new BadRequestException(problems.slice(0, 20));
    const ids = [...matched.keys()];
    const before = await this.db.select({ id: hrDocuments.id, key: hrDocuments.storageKey }).from(hrDocuments).where(and(eq(hrDocuments.kind, 'payslip'), eq(hrDocuments.period, month), inArray(hrDocuments.employeeId, ids)));
    const kept: { id: string; key: string; userId: string | null }[] = [];
    try {
      for (const { employee, file } of matched.values()) kept.push({ ...(await this.documents.store(user, employee.id, { kind: 'payslip', name: `Payslip, ${monthText(month)}`, shared: false, period: month }, file)), userId: employee.userId });
      await this.db.transaction(async (tx) => {
        // Only now does anyone see theirs, and the ones they replace go.
        if (before.length) await tx.delete(hrDocuments).where(inArray(hrDocuments.id, before.map((b) => b.id)));
        await tx.update(hrDocuments).set({ shared: true }).where(inArray(hrDocuments.id, kept.map((k) => k.id)));
        for (const k of kept) if (k.userId) await this.notifications.notify(tx, { type: 'hr', kind: 'payslip_ready', hrId: k.id, userIds: [k.userId] });
      });
    } catch (e) {
      if (kept.length) await this.db.delete(hrDocuments).where(inArray(hrDocuments.id, kept.map((k) => k.id)));
      await this.documents.discard(kept.map((k) => k.key));
      throw e;
    }
    await this.documents.discard(before.map((b) => b.key));
    return this.payslips(month);
  }

  /** Who has theirs for a month. */
  async payslips(month: string) {
    const { from, to } = monthOf(month);
    return this.db
      .select({ number: employees.number, name: employees.name, documentId: hrDocuments.id })
      .from(employees)
      .leftJoin(hrDocuments, and(eq(hrDocuments.employeeId, employees.id), eq(hrDocuments.kind, 'payslip'), eq(hrDocuments.period, month)))
      .where(and(inOrg(employees.orgId), sql`(${employees.joinedOn} is null or ${employees.joinedOn} <= ${to})`, sql`(${employees.status} <> 'left' or ${employees.lastWorkingDay} >= ${from})`))
      .orderBy(asc(employees.name));
  }
}
