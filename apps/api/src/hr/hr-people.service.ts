import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, isNull, ne, or, sql } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import { dayIn } from '../crm/days.js';
import type { Db } from '../database/db.js';
import { employees, hrLog, organisations, users } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { normalizeEmail } from '../users/normalize-email.js';
import { hasRole, isCustomer, type Role, type User } from '../users/user.js';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Whoever did it; no id for what FlowDesk does by itself. */
export type HrActor = { id: string | null; name: string };
type Changes = Record<string, { from: unknown; to: unknown }>;

export const logHr = (tx: Pick<Db, 'insert'>, actor: HrActor, action: string, employeeId: string | null, changes: Changes = {}) =>
  tx.insert(hrLog).values({ orgId: orgId(), actorId: actor.id, actorName: actor.name, action, employeeId, changes });

/** Who the directory shows: not people who have left, or whose first day hasn't come. */
export const inDirectory = () => and(ne(employees.status, 'left'), or(isNull(employees.joinedOn), sql`${employees.joinedOn} <= ${dayIn(new Date())}`))!;

/** The rows of a file by whose they are. */
export function byEmployee<T extends { employeeId: string }>(rows: T[]) {
  const each = new Map<string, T[]>();
  for (const row of rows) each.set(row.employeeId, [...(each.get(row.employeeId) ?? []), row]);
  return each;
}

/** For what a file changes: a line in each person's own log, as when it's done by hand. */
export async function logHrEach(tx: Pick<Db, 'insert'>, actor: HrActor, action: string, each: Map<string, Changes>) {
  const lines = [...each].map(([employeeId, changes]) => ({ orgId: orgId(), actorId: actor.id, actorName: actor.name, action, employeeId, changes }));
  for (let i = 0; i < lines.length; i += 500) await tx.insert(hrLog).values(lines.slice(i, i + 500));
}

/**
 * Who has the hr role, and what keeps an admin from getting it: an admin gives every other role,
 * resets passwords and switches accounts off, and each of those would be a way in to employee
 * records. So the role comes only from someone who has it, the first one is named when the module
 * is turned on and only while there are no records, and an HR person's password is reset by HR.
 */
@Injectable()
export class HrPeopleService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
  ) {}

  /** Whose employee record each account has, as far as the directory shows it to this person. */
  async recordsOfAccounts(user: User) {
    if (!this.access.usesHr(user)) return new Map<string, { number: string; name: string }>();
    const rows = await this.db
      .select({ userId: employees.userId, number: employees.number, name: employees.name })
      .from(employees)
      .where(and(inOrg(employees.orgId), sql`${employees.userId} is not null`, this.access.isHr(user) ? undefined : inDirectory()));
    return new Map(rows.map(({ userId, ...record }) => [userId!, record]));
  }

  /** Employees who could be given an account: they work here, have a work email and can't sign in yet. */
  async withoutAccount(user: User) {
    if (!this.access.usesHr(user)) return [];
    return this.db
      .select({ number: employees.number, name: employees.name, workEmail: employees.workEmail, jobTitle: employees.jobTitle })
      .from(employees)
      .where(and(inOrg(employees.orgId), isNull(employees.userId), sql`${employees.workEmail} is not null`, this.access.isHr(user) ? ne(employees.status, 'left') : inDirectory()))
      .orderBy(asc(sql`lower(${employees.name})`));
  }

  /**
   * The employee a new account is for. An account opens its employee's private details, so it goes to
   * the work email HR has for them and nowhere else, and whoever makes it never knows its password.
   */
  async forNewAccount(user: User, number: string, account: { email: string; password?: unknown }) {
    const found = (await this.withoutAccount(user)).find((e) => e.number === number.toUpperCase());
    if (!found) throw new BadRequestException('Choose someone who works here, has a work email on their record and has no account yet');
    if (account.password) throw new BadRequestException('For someone with an employee record, email them a link to choose their password: their account opens their private details');
    if (normalizeEmail(account.email) !== found.workEmail) throw new BadRequestException(`Use the work email on ${found.name}’s record. HR changes it there.`);
    return found;
  }

  /** Gives the employee the account just made for them. */
  async linkAccount(actor: User, number: string, account: { id: string; email: string }) {
    await this.db.transaction(async (tx) => {
      const [linked] = await tx
        .update(employees)
        .set({ userId: account.id, updatedAt: new Date() })
        .where(and(inOrg(employees.orgId), eq(employees.number, number), isNull(employees.userId), eq(employees.workEmail, account.email)))
        .returning({ id: employees.id });
      if (!linked) throw new ConflictException('The account is made, but their employee record changed meanwhile. HR can link it on the record.');
      await logHr(tx, actor, 'updated', linked.id, { userId: { from: null, to: account.email } });
    });
  }

  holders() {
    return this.db
      .select({ id: users.id, name: users.name, email: users.email, active: users.active })
      .from(users)
      .where(and(inOrg(users.orgId), sql`'hr' = any(${users.roles})`))
      .orderBy(asc(users.name));
  }

  async hasRecords(org = orgId()) {
    const [row] = await this.db.select({ id: employees.id }).from(employees).where(eq(employees.orgId, org)).limit(1);
    return !!row;
  }

  /** The first HR person, when the module is turned on. */
  async nameFirst(tx: Tx, actor: HrActor, userId: string) {
    await this.lock(tx);
    const [holder] = await tx.select({ id: users.id }).from(users).where(and(inOrg(users.orgId), sql`'hr' = any(${users.roles})`)).limit(1);
    if (holder) throw new ConflictException('Someone has the HR role already. They choose who else gets it.');
    const [record] = await tx.select({ id: employees.id }).from(employees).where(inOrg(employees.orgId)).limit(1);
    if (record) throw new ForbiddenException('There are employee records here, so an admin can’t choose who opens them. Whoever runs the server can: see “If nobody in HR can sign in” in the guide.');
    await this.add(tx, actor, userId, 'hr_first');
  }

  async give(actor: HrActor, userId: string) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      await this.add(tx, actor, userId, 'hr_given');
    });
    return this.holders();
  }

  async take(actor: HrActor, userId: string) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const person = await this.person(tx, userId);
      if (!person.roles.includes('hr')) throw new NotFoundException('They don’t have the HR role');
      await this.checkNotLast(tx, userId);
      const left = person.roles.filter((r) => r !== 'hr');
      await tx.update(users).set({ roles: left.length ? left : ['requester'] }).where(eq(users.id, userId));
      await logHr(tx, actor, 'hr_taken', null, { person: { from: person.name, to: null } });
    });
    return this.holders();
  }

  /**
   * Before someone's account is changed on the Users page. Returns the roles to save: the form an
   * admin fills in has no HR role, so saving it must neither take it away nor give it.
   */
  async checkAccountChange(actor: User, userId: string, change: { roles?: Role[]; active?: boolean; password?: unknown }) {
    const [person] = await this.db
      .select({ roles: users.roles })
      .from(users)
      .where(and(eq(users.id, userId), inOrg(users.orgId)));
    if (!person || !hasRole(person, 'hr')) return change.roles;
    if (change.password && actor.id !== userId && !hasRole(actor, 'hr'))
      throw new ForbiddenException('They work in HR, so only someone else in HR can reset their password. Otherwise an admin could sign in as them.');
    if (change.active === false) await this.checkNotLast(this.db, userId);
    return change.roles && [...change.roles, 'hr' as const];
  }

  /** So an employee, and HR, can see that someone else could have signed in as them. */
  async passwordReset(actor: User, userId: string) {
    const [employee] = await this.db
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.userId, userId), inOrg(employees.orgId)));
    if (employee && actor.id !== userId) await logHr(this.db, actor, 'password_reset', employee.id);
  }

  private async add(tx: Tx, actor: HrActor, userId: string, action: string) {
    const person = await this.person(tx, userId);
    if (isCustomer(person) || !person.active) throw new BadRequestException('Choose someone who works here and can sign in');
    if (person.roles.includes('hr')) throw new ConflictException(`${person.name} has the HR role already`);
    await tx.update(users).set({ roles: [...person.roles, 'hr'] }).where(eq(users.id, userId));
    await logHr(tx, actor, action, null, { person: { from: null, to: person.name } });
  }

  private async person(tx: Pick<Db, 'select'>, id: string) {
    const [person] = await tx
      .select({ name: users.name, roles: users.roles, active: users.active })
      .from(users)
      .where(and(eq(users.id, id), inOrg(users.orgId)));
    if (!person) throw new NotFoundException('No such person');
    return person;
  }

  private async checkNotLast(tx: Pick<Db, 'select'>, userId: string) {
    const [other] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(inOrg(users.orgId), eq(users.active, true), sql`${users.id} <> ${userId}`, sql`'hr' = any(${users.roles})`))
      .limit(1);
    if (!other) throw new BadRequestException('They’re the only one in HR who can sign in. HR gives someone else the role first.');
  }

  /** One change to who has the role, or to the reporting lines, at a time. */
  private lock(tx: Tx) {
    return lockHr(tx);
  }
}

/** Active people in HR, besides one: who hears about what has no one else to go to. */
export async function hrPeople(db: Pick<Db, 'select'>, besides: string | null = null) {
  const rows = await db.select({ id: users.id }).from(users).where(and(inOrg(users.orgId), eq(users.active, true), sql`'hr' = any(${users.roles})`));
  return rows.map((r) => r.id).filter((id) => id !== besides);
}

export const lockHr = (tx: Tx) => tx.select({ id: organisations.id }).from(organisations).where(eq(organisations.id, orgId())).for('update');
