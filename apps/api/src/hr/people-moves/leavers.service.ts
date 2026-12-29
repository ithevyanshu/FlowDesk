import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { SignInService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, lt, sql } from 'drizzle-orm';
import { dayIn } from '../../crm/days.js';
import type { Db } from '../../database/db.js';
import { employees, hrDocuments, users } from '../../database/schema.js';
import { inOrg } from '../../tenancy/tenant.js';
import type { User } from '../../users/user.js';
import { DocumentsService } from '../documents/documents.service.js';
import { EmployeesService } from '../employees.service.js';
import { lockHr, logHr, type HrActor } from '../hr-people.service.js';
import { HrSettingsService } from '../hr-settings.service.js';
import type { UpdateEmployeeDto } from '../hr.schemas.js';

const SYSTEM: HrActor = { id: null, name: 'FlowDesk' };

/** What happens after someone's last day: their account goes off, and in time their record goes too. */
@Injectable()
export class LeaversService {
  private readonly logger = new Logger(LeaversService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly signIns: SignInService,
    private readonly settings: HrSettingsService,
    private readonly people: EmployeesService,
    private readonly documents: DocumentsService,
  ) {}

  /** HR's change to a record. Marking someone as left has the same effect as their last day passing. */
  async update(user: User, ref: string, input: UpdateEmployeeDto) {
    const { employee } = await this.people.open(user, ref);
    const after = await this.people.update(user, employee.id, input);
    if (input.status === 'left' && employee.status !== 'left') await this.accountOff(user, employee.id, employee.userId);
    return after;
  }

  /** People on notice whose last day is over have left. */
  async close(day = dayIn(new Date())) {
    const gone = await this.db.select({ id: employees.id, userId: employees.userId }).from(employees).where(and(inOrg(employees.orgId), eq(employees.status, 'notice'), lt(employees.lastWorkingDay, day)));
    for (const { id, userId } of gone) {
      const [changed] = await this.db.transaction(async (tx) => {
        const rows = await tx.update(employees).set({ status: 'left' }).where(and(eq(employees.id, id), eq(employees.status, 'notice'))).returning({ id: employees.id });
        if (rows.length) await logHr(tx, SYSTEM, 'updated', id, { status: { from: 'notice', to: 'left' } });
        return rows;
      });
      if (changed) await this.accountOff(SYSTEM, id, userId);
    }
    return gone.length;
  }

  /**
   * Switches a leaver's account off and signs them out everywhere. The last person who can run the
   * workspace, or HR, keeps theirs: HR's log says so, and someone has to take over first.
   */
  async accountOff(actor: HrActor, employeeId: string, userId: string | null) {
    if (!userId || !(await this.settings.get()).switchOffLeavers) return;
    const done = await this.db.transaction(async (tx) => {
      await lockHr(tx);
      const [account] = await tx.select({ active: users.active, roles: users.roles }).from(users).where(and(eq(users.id, userId), inOrg(users.orgId)));
      if (!account?.active) return false;
      for (const role of ['admin', 'hr'] as const) {
        if (!account.roles.includes(role)) continue;
        const [other] = await tx.select({ id: users.id }).from(users).where(and(inOrg(users.orgId), eq(users.active, true), sql`${users.id} <> ${userId}`, sql`${role} = any(${users.roles})`)).limit(1);
        if (other) continue;
        await logHr(tx, actor, 'account_kept', employeeId, { role: { from: null, to: role } });
        return false;
      }
      await tx.update(users).set({ active: false }).where(eq(users.id, userId));
      await logHr(tx, actor, 'account_off', employeeId);
      return true;
    });
    if (done) await this.signIns.signOutEverywhere(userId);
  }

  // ---------------------------------------------------------------- deleting

  /** People who left longer ago than the workspace keeps records. Nothing goes by itself: HR deletes each. */
  async dueForDeletion(day = dayIn(new Date())) {
    const { retentionMonths } = await this.settings.get();
    if (!retentionMonths) return { retentionMonths, people: [] };
    const people = await this.db
      .select({ number: employees.number, name: employees.name, lastWorkingDay: employees.lastWorkingDay })
      .from(employees)
      .where(and(inOrg(employees.orgId), eq(employees.status, 'left'), sql`${employees.lastWorkingDay} + make_interval(months => ${retentionMonths}) <= ${day}::date`))
      .orderBy(asc(employees.lastWorkingDay));
    return { retentionMonths, people };
  }

  /** For good: the record, its private details, leave, documents and history. The number typed again guards against a slip. */
  async delete(user: User, ref: string, number: string) {
    const { employee } = await this.people.open(user, ref);
    if (employee.userId === user.id) throw new ForbiddenException('Someone else in HR deletes your record');
    if (employee.status !== 'left') throw new BadRequestException('Only the record of someone who has left can be deleted');
    if (number.toUpperCase() !== employee.number) throw new BadRequestException(`Type ${employee.number} to delete this record`);
    const files = await this.db.select({ key: hrDocuments.storageKey }).from(hrDocuments).where(eq(hrDocuments.employeeId, employee.id));
    await this.db.transaction(async (tx) => {
      await lockHr(tx);
      await tx.update(employees).set({ managerId: null }).where(eq(employees.managerId, employee.id));
      await tx.delete(employees).where(eq(employees.id, employee.id));
      // Who deleted it and when, by number: the name would keep part of what's to go.
      await logHr(tx, user, 'record_deleted', null, { number: { from: employee.number, to: null } });
    });
    await this.documents.discard(files.map((f) => f.key));
    this.logger.log(`HR: record ${employee.number} deleted`);
  }
}

