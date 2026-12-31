import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { alias } from 'drizzle-orm/pg-core';
import { and, asc, count, desc, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import { filterSql, type FilterFields } from '../conditions/conditions.js';
import type { Db } from '../database/db.js';
import { assetClasses, assets, businessCalendars, candidates, departments, employeeCorrections, employeePrivate, employees, EMPLOYEE_STATUSES, EMPLOYMENT_TYPES, hrLog, users, type CorrectionState } from '../database/schema.js';
import { nextNumber } from '../tenancy/numbers.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { isCustomer, type User } from '../users/user.js';
import { inDirectory, lockHr, logHr, type Tx } from './hr-people.service.js';
import type { CreateEmployeeDto, DecideDto, DepartmentDto, ListEmployeesQuery, UpdateEmployeeDto } from './hr.schemas.js';
import { PRIVATE_FIELDS, seal, unseal, type PrivateDetails } from './private-details.js';

const managers = alias(employees, 'managers');
export type Employee = typeof employees.$inferSelect;

/** What everyone inside sees of a colleague. */
const DIRECTORY = {
  id: employees.id,
  number: employees.number,
  name: employees.name,
  jobTitle: employees.jobTitle,
  location: employees.location,
  workEmail: employees.workEmail,
  workPhone: employees.workPhone,
  department: { id: departments.id, name: departments.name },
  manager: { id: managers.id, number: managers.number, name: managers.name },
};
/** Added for the employee, their managers and HR. */
const EMPLOYMENT = {
  type: employees.type,
  status: employees.status,
  joinedOn: employees.joinedOn,
  probationEndsOn: employees.probationEndsOn,
  lastWorkingDay: employees.lastWorkingDay,
};

/** What the list sorts and filters on, by the web app's column keys. */
const DIRECTORY_FILTERS: FilterFields = {
  name: { kind: 'text', expr: employees.name },
  number: { kind: 'text', expr: employees.number },
  job: { kind: 'text', expr: employees.jobTitle },
  location: { kind: 'text', expr: employees.location },
  department: { kind: 'text', expr: departments.name },
  // The joined name, so a manager who left stays as hidden here as in the list.
  manager: { kind: 'text', expr: managers.name },
  email: { kind: 'text', expr: employees.workEmail },
  phone: { kind: 'text', expr: employees.workPhone },
};
/** Only for those the list shows EMPLOYMENT to: a filter or an order would give it away to others. */
const EMPLOYMENT_FILTERS: FilterFields = {
  type: { kind: 'choice', expr: employees.type, choices: EMPLOYMENT_TYPES },
  status: { kind: 'choice', expr: employees.status, choices: EMPLOYEE_STATUSES },
  joined: { kind: 'day', expr: employees.joinedOn },
  probation: { kind: 'day', expr: employees.probationEndsOn },
  lastDay: { kind: 'day', expr: employees.lastWorkingDay },
};

/** How far someone's access to one record reaches. */
export type Level = 'hr' | 'self' | 'manager' | 'colleague';

const uniqueConstraint = (e: unknown) => {
  const pg = ((e as { cause?: unknown }).cause ?? e) as { code?: string; constraint?: string };
  return pg.code === '23505' ? (pg.constraint ?? '') : null;
};

/**
 * Employee records. Who sees what is decided here and nowhere else:
 * the directory for everyone inside, employment details for the employee, everyone above them and HR,
 * private details for the employee and HR.
 */
@Injectable()
export class EmployeesService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
  ) {}

  // ---------------------------------------------------------------- who sees what

  /** The record of the person asking, if they have one. */
  async own(user: User) {
    const [row] = await this.db
      .select({ id: employees.id, number: employees.number, status: employees.status })
      .from(employees)
      .where(and(eq(employees.userId, user.id), inOrg(employees.orgId)));
    return row;
  }

  /** Everyone below someone, at any depth. UNION drops repeats, so even a loop would end. */
  below(managerId: string): SQL {
    return sql`${employees.id} in (
      with recursive team as (
        select id from employees where manager_id = ${managerId} and org_id = ${orgId()}
        union
        select e.id from employees e join team t on e.manager_id = t.id
      ) select id from team where id <> ${managerId})`;
  }

  /** Who the directory shows: not people who have left, or whose first day hasn't come. */
  listed() {
    return inDirectory();
  }

  async teamOf(user: User): Promise<SQL | null> {
    const own = await this.own(user);
    return own && own.status !== 'left' ? this.below(own.id) : null;
  }

  /** The record and how much of it this person sees. One they can't see at all doesn't exist for them. */
  async open(user: User, ref: string): Promise<{ employee: Employee; level: Level }> {
    const [employee] = await this.db.select().from(employees).where(this.byRef(ref));
    if (!employee) throw new NotFoundException('No such employee');
    if (this.access.isHr(user)) return { employee, level: 'hr' };
    if (employee.userId === user.id) return { employee, level: 'self' };
    const team = await this.teamOf(user);
    const seen = async (condition: SQL) => (await this.db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, employee.id), condition))).length > 0;
    if (team && employee.status !== 'left' && (await seen(team))) return { employee, level: 'manager' };
    if (await seen(this.listed())) return { employee, level: 'colleague' };
    throw new NotFoundException('No such employee');
  }

  private byRef(ref: string) {
    return and(inOrg(employees.orgId), /^emp/i.test(ref) ? eq(employees.number, ref.toUpperCase()) : eq(employees.id, ref));
  }

  // ---------------------------------------------------------------- reading

  /** Who the person asking is here: their own record's number, and whether anyone reports to them. */
  async me(user: User) {
    const own = await this.own(user);
    const team = own && own.status !== 'left' ? await this.db.select({ n: count() }).from(employees).where(and(this.below(own.id), ne(employees.status, 'left'))) : [];
    const [open] = this.access.isHr(user) ? await this.db.select({ n: count() }).from(employeeCorrections).where(and(inOrg(employeeCorrections.orgId), eq(employeeCorrections.state, 'open'))) : [];
    return { hr: this.access.isHr(user), number: own?.number ?? null, team: team[0]?.n ?? 0, openCorrections: open?.n ?? 0 };
  }

  async findAll(user: User, query: ListEmployeesQuery) {
    const hr = this.access.isHr(user);
    const team = query.scope === 'team' ? ((await this.teamOf(user)) ?? sql`false`) : undefined;
    const status = query.status === 'left' ? eq(employees.status, 'left') : query.status === 'current' ? ne(employees.status, 'left') : undefined;
    // A manager's team is theirs from the day HR adds someone; the directory waits for the first day.
    const shown = hr ? status : team ? ne(employees.status, 'left') : this.listed();
    const like = query.q && `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
    const fields = hr || team ? { ...DIRECTORY_FILTERS, ...EMPLOYMENT_FILTERS } : DIRECTORY_FILTERS;
    const sorted = query.sort && Object.hasOwn(fields, query.sort) ? fields[query.sort] : undefined;
    const by = sorted && (sorted.kind === 'text' ? sql`nullif(lower(${sorted.expr}), '')` : sorted.expr);
    const order = by && (query.dir === 'desc' ? sql`${by} desc nulls last` : sql`${by} asc nulls last`);
    const theirManager = and(eq(managers.id, employees.managerId), hr ? undefined : ne(managers.status, 'left'));
    const where = and(
      inOrg(employees.orgId),
      shown,
      filterSql(query.filter, fields),
      team,
      query.department ? eq(employees.departmentId, query.department) : undefined,
      like ? or(ilike(employees.name, like), ilike(employees.number, like), ilike(employees.jobTitle, like), ilike(employees.workEmail, like), ilike(departments.name, like), ilike(employees.location, like)) : undefined,
    );
    const [items, [total]] = await Promise.all([
      this.db
        .select(hr || team ? { ...DIRECTORY, ...EMPLOYMENT } : DIRECTORY)
        .from(employees)
        .leftJoin(departments, eq(departments.id, employees.departmentId))
        .leftJoin(managers, theirManager)
        .where(where)
        .orderBy(...(order ? [order] : []), asc(sql`lower(${employees.name})`), asc(employees.number))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ n: count() }).from(employees).leftJoin(departments, eq(departments.id, employees.departmentId)).leftJoin(managers, theirManager).where(where),
    ]);
    return { items, total: total.n, page: query.page, pageSize: query.pageSize };
  }

  async findOne(user: User, ref: string) {
    const { employee, level } = await this.open(user, ref);
    const hr = level === 'hr';
    const [row] = await this.db
      .select(level === 'colleague' ? DIRECTORY : { ...DIRECTORY, ...EMPLOYMENT })
      .from(employees)
      .leftJoin(departments, eq(departments.id, employees.departmentId))
      .leftJoin(managers, and(eq(managers.id, employees.managerId), hr ? undefined : ne(managers.status, 'left')))
      .where(eq(employees.id, employee.id));
    const reports = await this.db
      .select({ id: employees.id, number: employees.number, name: employees.name, jobTitle: employees.jobTitle })
      .from(employees)
      .where(and(eq(employees.managerId, employee.id), inOrg(employees.orgId), hr ? ne(employees.status, 'left') : this.listed()))
      .orderBy(asc(employees.name));
    const [account] = hr && employee.userId ? await this.db.select({ id: users.id, name: users.name, email: users.email, active: users.active }).from(users).where(eq(users.id, employee.userId)) : [];
    const [candidate] = hr ? await this.db.select({ id: candidates.id }).from(candidates).where(and(eq(candidates.employeeId, employee.id), inOrg(candidates.orgId))).limit(1) : [];
    return {
      ...row,
      reports,
      ...(hr && { account: account ?? null, candidateId: candidate?.id ?? null }),
      self: employee.userId === user.id,
      /** Whether private details can be opened: the employee's own, or HR. Asked for apart, as each opening is logged. */
      seesPrivate: hr || level === 'self',
      canEdit: hr,
      ...(hr && { calendarId: employee.calendarId }),
      updatedAt: hr ? employee.updatedAt : undefined,
    };
  }

  /** What they have to give back one day: for them, the people above them and HR, whoever else sees the assets. */
  async assets(user: User, ref: string) {
    const { employee, level } = await this.open(user, ref);
    if (level === 'colleague') throw new ForbiddenException('Only they, the people above them and HR see what they have');
    if (!employee.userId) return [];
    return this.db
      .select({ id: assets.id, tag: assets.tag, name: assets.name, class: assetClasses.name, status: assets.status })
      .from(assets)
      .innerJoin(assetClasses, eq(assetClasses.id, assets.classId))
      .where(and(inOrg(assets.orgId), eq(assets.ownerId, employee.userId), ne(assets.status, 'retired')))
      .orderBy(asc(assets.tag))
      .limit(200);
  }

  /** Everyone in the directory with who they report to, for the web app to draw. */
  async chart() {
    const rows = await this.db
      .select({ id: employees.id, number: employees.number, name: employees.name, jobTitle: employees.jobTitle, department: departments.name, managerId: employees.managerId })
      .from(employees)
      .leftJoin(departments, eq(departments.id, employees.departmentId))
      .where(and(inOrg(employees.orgId), this.listed()))
      .orderBy(asc(sql`lower(${employees.name})`));
    const shown = new Set(rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, managerId: r.managerId && shown.has(r.managerId) ? r.managerId : null }));
  }

  // ---------------------------------------------------------------- private details

  async privateDetails(user: User, ref: string): Promise<PrivateDetails> {
    const employee = await this.openPrivate(user, ref);
    const [row] = await this.db.select().from(employeePrivate).where(eq(employeePrivate.employeeId, employee.id));
    const details = row ? unseal<PrivateDetails>(row.data) : {};
    // Logged before it's sent: no log, no details.
    if (employee.userId !== user.id) await logHr(this.db, user, 'private_opened', employee.id);
    return details;
  }

  async updatePrivate(user: User, ref: string, input: PrivateDetails) {
    const { employee } = await this.open(user, ref);
    await this.db.transaction(async (tx) => {
      await lockHr(tx);
      const [row] = await tx.select().from(employeePrivate).where(eq(employeePrivate.employeeId, employee.id));
      const before = row ? unseal<PrivateDetails>(row.data) : {};
      const changed = PRIVATE_FIELDS.filter((k) => input[k] !== undefined && input[k] !== (before[k] ?? ''));
      if (!changed.length) return;
      await this.savePrivate(tx, employee.id, { ...before, ...input });
      // Which ones, never what they were or are.
      await logHr(tx, user, 'private_changed', employee.id, Object.fromEntries(changed.map((k) => [k, { from: null, to: null }])));
    });
    return { saved: true };
  }

  async savePrivate(tx: Tx, employeeId: string, details: PrivateDetails) {
    const data = seal(Object.fromEntries(Object.entries(details).filter(([, v]) => v)));
    await tx
      .insert(employeePrivate)
      .values({ employeeId, orgId: orgId(), data })
      .onConflictDoUpdate({ target: employeePrivate.employeeId, set: { data, updatedAt: new Date() } });
  }

  private async openPrivate(user: User, ref: string) {
    const { employee, level } = await this.open(user, ref);
    if (level !== 'hr' && level !== 'self') throw new ForbiddenException('Only the employee and HR see private details');
    return employee;
  }

  /** What happened to a record: all of it for HR; for the employee, who opened or changed their private details. */
  async log(user: User, ref: string) {
    const employee = await this.openPrivate(user, ref);
    const rows = await this.db
      .select({ id: hrLog.id, actor: hrLog.actorName, action: hrLog.action, changes: hrLog.changes, createdAt: hrLog.createdAt })
      .from(hrLog)
      .where(and(eq(hrLog.employeeId, employee.id), this.access.isHr(user) ? undefined : inArray(hrLog.action, ['private_opened', 'private_changed', 'password_reset', 'pay_opened', 'pay_changed', 'review_read', 'review_finished'])))
      .orderBy(desc(hrLog.createdAt), desc(hrLog.id))
      .limit(200);
    return rows;
  }

  /** Who was given or lost the hr role, and changes to departments. */
  setupLog() {
    return this.db
      .select({ id: hrLog.id, actor: hrLog.actorName, action: hrLog.action, changes: hrLog.changes, createdAt: hrLog.createdAt })
      .from(hrLog)
      .where(and(inOrg(hrLog.orgId), isNull(hrLog.employeeId)))
      .orderBy(desc(hrLog.createdAt), desc(hrLog.id))
      .limit(200);
  }

  // ---------------------------------------------------------------- HR's work

  /** `and` runs in the same transaction, for what has to happen with it or not at all. */
  async create(user: User, input: CreateEmployeeDto, and?: (tx: Tx, id: string) => Promise<unknown>) {
    const id = await this.saving(() =>
      this.db.transaction(async (tx) => {
        await lockHr(tx);
        const { manager, ...rest } = input;
        const values = { ...rest, managerId: manager ? await this.managerId(tx, manager) : null };
        await this.check(tx, values);
        const made = await this.insert(tx, user, values);
        await and?.(tx, made);
        return made;
      }),
    );
    return this.findOne(user, id);
  }

  /** Inside the caller's transaction, which has checked the values. */
  async insert(tx: Tx, user: User, values: Omit<typeof employees.$inferInsert, 'orgId' | 'number'>) {
    const number = `EMP${String(await nextNumber(tx, 'employee')).padStart(7, '0')}`;
    const [row] = await tx
      .insert(employees)
      .values({ ...values, orgId: orgId(), number })
      .returning({ id: employees.id });
    await logHr(tx, user, 'created', row.id);
    return row.id;
  }

  /**
   * A record for each account: a new one with the account's name and email, or the one with that work
   * email that had no account yet. All or none.
   */
  async createFromAccounts(user: User, userIds: string[]) {
    const ids = [...new Set(userIds)];
    return this.saving(() =>
      this.db.transaction(async (tx) => {
        await lockHr(tx);
        const accounts = await tx
          .select({ id: users.id, name: users.name, email: users.email, record: employees.number })
          .from(users)
          .leftJoin(employees, eq(employees.userId, users.id))
          .where(and(inOrg(users.orgId), inArray(users.id, ids), eq(users.active, true), sql`not ('customer' = any(${users.roles}))`))
          .orderBy(asc(sql`lower(${users.name})`));
        if (accounts.length !== ids.length) throw new BadRequestException('Choose the accounts of people who work here and can sign in');
        const taken = accounts.find((a) => a.record);
        if (taken) throw new ConflictException(`${taken.name} has an employee record already: ${taken.record}`);
        const here = await tx
          .select({ id: employees.id, workEmail: employees.workEmail, userId: employees.userId, name: employees.name })
          .from(employees)
          .where(and(inOrg(employees.orgId), inArray(employees.workEmail, accounts.map((a) => a.email))));
        const byEmail = new Map(here.map((e) => [e.workEmail, e]));
        const result = { created: 0, linked: 0 };
        for (const a of accounts) {
          const known = byEmail.get(a.email);
          if (known?.userId) throw new ConflictException(`${known.name}’s record has the work email ${a.email} and another account`);
          if (known) {
            await tx.update(employees).set({ userId: a.id, updatedAt: new Date() }).where(eq(employees.id, known.id));
            await logHr(tx, user, 'updated', known.id, { userId: { from: null, to: a.email } });
            result.linked++;
          } else {
            await this.insert(tx, user, { name: a.name, workEmail: a.email, userId: a.id });
            result.created++;
          }
        }
        return result;
      }),
    );
  }

  async update(user: User, ref: string, input: UpdateEmployeeDto) {
    const { employee } = await this.open(user, ref);
    await this.saving(() =>
      this.db.transaction(async (tx) => {
        await lockHr(tx);
        const [before] = await tx.select().from(employees).where(eq(employees.id, employee.id));
        const { manager, ...rest } = input;
        const values: Partial<Employee> = { ...rest };
        if (manager !== undefined) values.managerId = manager === null ? null : await this.managerId(tx, manager);
        const changed = (Object.keys(values) as (keyof Employee)[]).filter((k) => values[k] !== undefined && values[k] !== before[k]);
        if (!changed.length) return;
        await this.check(tx, { ...before, ...values }, employee.id, before);
        await tx
          .update(employees)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(employees.id, employee.id));
        const names = await this.namesFor(tx, before, values);
        await logHr(
          tx,
          user,
          'updated',
          employee.id,
          Object.fromEntries(changed.map((k) => [k, { from: names(k, before[k]), to: names(k, values[k]) }])),
        );
      }),
    );
    return this.findOne(user, employee.id);
  }

  /** People, departments and accounts by name in the log, as their ids say nothing to a reader. */
  private async namesFor(tx: Tx, ...rows: Partial<Employee>[]) {
    const ids = (key: 'managerId' | 'departmentId' | 'userId' | 'calendarId') => rows.map((r) => r[key]).filter((id): id is string => !!id);
    const names = new Map<string, string>();
    const add = async (found: Promise<{ id: string; name: string }[]>) => (await found).forEach((r) => names.set(r.id, r.name));
    if (ids('managerId').length) await add(tx.select({ id: employees.id, name: employees.name }).from(employees).where(inArray(employees.id, ids('managerId'))));
    if (ids('departmentId').length) await add(tx.select({ id: departments.id, name: departments.name }).from(departments).where(inArray(departments.id, ids('departmentId'))));
    if (ids('userId').length) await add(tx.select({ id: users.id, name: users.email }).from(users).where(inArray(users.id, ids('userId'))));
    if (ids('calendarId').length) await add(tx.select({ id: businessCalendars.id, name: businessCalendars.name }).from(businessCalendars).where(inArray(businessCalendars.id, ids('calendarId'))));
    return (key: keyof Employee, value: unknown) => (['managerId', 'departmentId', 'userId', 'calendarId'].includes(key) ? (names.get(value as string) ?? null) : value);
  }

  private async managerId(tx: Tx, ref: string) {
    const [row] = await tx.select({ id: employees.id }).from(employees).where(this.byRef(ref));
    if (!row) throw new BadRequestException('No such manager');
    return row.id;
  }

  private async check(tx: Tx, values: Partial<typeof employees.$inferInsert>, id?: string, before?: Employee) {
    const problem = dateProblem(values);
    if (problem) throw new BadRequestException(problem);
    if (values.departmentId && values.departmentId !== before?.departmentId) {
      const [found] = await tx.select({ id: departments.id }).from(departments).where(and(eq(departments.id, values.departmentId), inOrg(departments.orgId)));
      if (!found) throw new BadRequestException('No such department');
    }
    if (values.userId && values.userId !== before?.userId) {
      const [account] = await tx.select({ roles: users.roles }).from(users).where(and(eq(users.id, values.userId), inOrg(users.orgId)));
      if (!account || isCustomer(account)) throw new BadRequestException('Choose the account of someone who works here');
    }
    if (values.calendarId && values.calendarId !== before?.calendarId) {
      const [found] = await tx.select({ id: businessCalendars.id }).from(businessCalendars).where(and(eq(businessCalendars.id, values.calendarId), inOrg(businessCalendars.orgId)));
      if (!found) throw new BadRequestException('No such calendar');
    }
    if (values.managerId && values.managerId !== before?.managerId) {
      const [manager] = await tx.select({ status: employees.status }).from(employees).where(eq(employees.id, values.managerId));
      if (manager?.status === 'left') throw new BadRequestException('That manager has left');
      if (id) {
        const [loop] = await tx.select({ id: employees.id }).from(employees).where(and(eq(employees.id, values.managerId), or(eq(employees.id, id), this.below(id))));
        if (loop) throw new BadRequestException('They can’t report to themselves, or to someone who reports to them');
      }
    }
  }

  private async saving<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (e) {
      const constraint = uniqueConstraint(e);
      if (constraint === 'employees_org_email_uq') throw new ConflictException('Another employee has that work email');
      if (constraint === 'employees_user_uq') throw new ConflictException('That account belongs to another employee');
      if (constraint === 'departments_org_name_uq') throw new ConflictException('There’s a department with that name already');
      throw e;
    }
  }

  /** Accounts an employee can be linked to: HR people needn't have access to the Users page. */
  accounts() {
    return this.db
      .select({ id: users.id, name: users.name, email: users.email, employee: employees.number })
      .from(users)
      .leftJoin(employees, eq(employees.userId, users.id))
      .where(and(inOrg(users.orgId), eq(users.active, true), sql`not ('customer' = any(${users.roles}))`))
      .orderBy(asc(users.name));
  }

  // ---------------------------------------------------------------- departments

  departments() {
    return this.db
      .select({ id: departments.id, name: departments.name, people: sql<number>`count(${employees.id})::int` })
      .from(departments)
      .leftJoin(employees, and(eq(employees.departmentId, departments.id), this.listed()))
      .where(inOrg(departments.orgId))
      .groupBy(departments.id)
      .orderBy(asc(sql`lower(${departments.name})`));
  }

  async addDepartment(user: User, { name }: DepartmentDto) {
    return this.saving(() =>
      this.db.transaction(async (tx) => {
        const [row] = await tx.insert(departments).values({ orgId: orgId(), name }).returning({ id: departments.id, name: departments.name });
        await logHr(tx, user, 'department_added', null, { name: { from: null, to: name } });
        return row;
      }),
    );
  }

  async renameDepartment(user: User, id: string, { name }: DepartmentDto) {
    return this.saving(() =>
      this.db.transaction(async (tx) => {
        const [before] = await tx.select().from(departments).where(and(eq(departments.id, id), inOrg(departments.orgId))).for('update');
        if (!before) throw new NotFoundException('No such department');
        if (before.name !== name) {
          await tx.update(departments).set({ name }).where(eq(departments.id, id));
          await logHr(tx, user, 'department_renamed', null, { name: { from: before.name, to: name } });
        }
        return { id, name };
      }),
    );
  }

  async removeDepartment(user: User, id: string) {
    await this.db.transaction(async (tx) => {
      await lockHr(tx);
      const [before] = await tx.select().from(departments).where(and(eq(departments.id, id), inOrg(departments.orgId)));
      if (!before) throw new NotFoundException('No such department');
      const [someone] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.departmentId, id)).limit(1);
      if (someone) throw new ConflictException('People are in this department, or were when they left. Move them to another first.');
      await tx.delete(departments).where(eq(departments.id, id));
      await logHr(tx, user, 'department_removed', null, { name: { from: before.name, to: null } });
    });
  }

  // ---------------------------------------------------------------- corrections

  /** Someone says what's wrong in their own record. HR makes the change. */
  async suggest(user: User, message: string) {
    const own = await this.own(user);
    if (!own) throw new BadRequestException('You don’t have an employee record here yet. Ask HR to add you.');
    const [open] = await this.db.select({ n: count() }).from(employeeCorrections).where(and(eq(employeeCorrections.employeeId, own.id), eq(employeeCorrections.state, 'open')));
    if (open.n >= 10) throw new ConflictException('HR has ten corrections from you to look at already. Wait for an answer first.');
    await this.db.insert(employeeCorrections).values({ orgId: orgId(), employeeId: own.id, message: seal(message) });
    return this.myCorrections(user);
  }

  async myCorrections(user: User) {
    const own = await this.own(user);
    return own ? this.corrections(eq(employeeCorrections.employeeId, own.id)) : [];
  }

  correctionsIn(state: CorrectionState) {
    return this.corrections(eq(employeeCorrections.state, state));
  }

  private async corrections(where: SQL) {
    const rows = await this.db
      .select({
        id: employeeCorrections.id,
        message: employeeCorrections.message,
        state: employeeCorrections.state,
        reply: employeeCorrections.reply,
        createdAt: employeeCorrections.createdAt,
        decidedAt: employeeCorrections.decidedAt,
        decidedBy: users.name,
        employee: { number: employees.number, name: employees.name },
      })
      .from(employeeCorrections)
      .innerJoin(employees, eq(employees.id, employeeCorrections.employeeId))
      .leftJoin(users, eq(users.id, employeeCorrections.decidedById))
      .where(and(inOrg(employeeCorrections.orgId), where))
      .orderBy(desc(employeeCorrections.createdAt))
      .limit(100);
    return rows.map((r) => ({ ...r, message: unseal<string>(r.message), reply: r.reply && unseal<string>(r.reply) }));
  }

  async decide(user: User, id: string, { state, reply }: DecideDto) {
    if (state === 'declined' && !reply) throw new BadRequestException('Say why, so they know');
    const [row] = await this.db
      .update(employeeCorrections)
      .set({ state, reply: reply ? seal(reply) : null, decidedById: user.id, decidedAt: new Date() })
      .where(and(eq(employeeCorrections.id, id), inOrg(employeeCorrections.orgId), eq(employeeCorrections.state, 'open')))
      .returning({ employeeId: employeeCorrections.employeeId });
    if (!row) throw new NotFoundException('That correction was answered already');
    await logHr(this.db, user, state === 'done' ? 'correction_done' : 'correction_declined', row.employeeId);
    return { id, state };
  }
}

export function dateProblem(v: Partial<typeof employees.$inferInsert>) {
  if (v.status === 'left' && !v.lastWorkingDay) return 'Someone who has left needs a last working day';
  if (v.joinedOn && v.probationEndsOn && v.probationEndsOn < v.joinedOn) return 'Probation can’t end before they joined';
  if (v.joinedOn && v.lastWorkingDay && v.lastWorkingDay < v.joinedOn) return 'Their last working day can’t be before they joined';
  return null;
}
