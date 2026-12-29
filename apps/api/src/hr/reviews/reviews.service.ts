import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, isNotNull, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import { AccessService } from '../../access/access.service.js';
import { dayIn } from '../../crm/days.js';
import type { Db } from '../../database/db.js';
import { employees, goals, reviewCycles, reviews } from '../../database/schema.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { inOrg, orgId } from '../../tenancy/tenant.js';
import type { User } from '../../users/user.js';
import { EmployeesService, type Employee } from '../employees.service.js';
import { hrPeople, logHr } from '../hr-people.service.js';
import { seal, unseal } from '../private-details.js';
import type { CycleDto, GoalDto, ManagerReviewDto, SelfReviewDto, UpdateGoalDto } from './reviews.schemas.js';

type Written = { answers: string[]; rating?: string | null };
type Row = { review: typeof reviews.$inferSelect; cycle: typeof reviewCycles.$inferSelect; employee: Employee };
const today = () => dayIn(new Date());

/**
 * Goals and reviews. The person, everyone above them and HR see them, colleagues don't. Someone's
 * manager doesn't see what they write until they finish it, nor they their manager's.
 */
@Injectable()
export class ReviewsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly people: EmployeesService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- goals

  async goals(user: User, ref: string) {
    const employee = await this.whose(user, ref);
    return this.db.select().from(goals).where(eq(goals.employeeId, employee.id)).orderBy(asc(goals.state), asc(goals.dueOn), desc(goals.createdAt)).limit(200);
  }

  async addGoal(user: User, ref: string, input: GoalDto) {
    const employee = await this.whose(user, ref);
    await this.db.insert(goals).values({ ...input, orgId: orgId(), employeeId: employee.id, addedByName: user.name });
    return this.goals(user, employee.id);
  }

  async updateGoal(user: User, id: string, input: UpdateGoalDto) {
    const goal = await this.goal(user, id);
    if (Object.keys(input).length) await this.db.update(goals).set({ ...input, ...(input.state === 'done' && { progress: 100 }), updatedAt: new Date() }).where(eq(goals.id, id));
    return this.goals(user, goal.employeeId);
  }

  async removeGoal(user: User, id: string) {
    const goal = await this.goal(user, id);
    await this.db.delete(goals).where(eq(goals.id, id));
    return this.goals(user, goal.employeeId);
  }

  private async goal(user: User, id: string) {
    const [goal] = await this.db.select().from(goals).where(and(eq(goals.id, id), inOrg(goals.orgId)));
    if (!goal || !(await this.whose(user, goal.employeeId).catch(() => null))) throw new NotFoundException('No such goal');
    return goal;
  }

  private async whose(user: User, ref: string) {
    const { employee, level } = await this.people.open(user, ref);
    if (level === 'colleague') throw new ForbiddenException('Only they, the people they report to and HR see this');
    return employee;
  }

  // ---------------------------------------------------------------- cycles

  async cycles() {
    return this.db
      .select({
        id: reviewCycles.id,
        name: reviewCycles.name,
        fromDay: reviewCycles.fromDay,
        toDay: reviewCycles.toDay,
        selfDue: reviewCycles.selfDue,
        managerDue: reviewCycles.managerDue,
        selfQuestions: reviewCycles.selfQuestions,
        managerQuestions: reviewCycles.managerQuestions,
        ratings: reviewCycles.ratings,
        closedAt: reviewCycles.closedAt,
        people: sql<number>`count(${reviews.id})::int`,
        selfDone: sql<number>`count(${reviews.selfDoneAt})::int`,
        managerDone: sql<number>`count(${reviews.managerDoneAt})::int`,
      })
      .from(reviewCycles)
      .leftJoin(reviews, eq(reviews.cycleId, reviewCycles.id))
      .where(inOrg(reviewCycles.orgId))
      .groupBy(reviewCycles.id)
      .orderBy(desc(reviewCycles.createdAt));
  }

  /** Everyone who works here and had joined by the last day it's about gets a review, and an email. */
  async open(user: User, input: CycleDto) {
    if (input.selfDue < today()) throw new BadRequestException('Give people a day that’s still to come');
    await this.db.transaction(async (tx) => {
      const [cycle] = await tx.insert(reviewCycles).values({ ...input, orgId: orgId() }).onConflictDoNothing().returning({ id: reviewCycles.id });
      if (!cycle) throw new ConflictException('There’s a round with that name already');
      const staff = await tx
        .select({ id: employees.id, userId: employees.userId })
        .from(employees)
        .where(and(inOrg(employees.orgId), this.people.listed(), sql`(${employees.joinedOn} is null or ${employees.joinedOn} <= ${input.toDay})`));
      if (!staff.length) throw new BadRequestException('Nobody worked here then');
      const made = await tx.insert(reviews).values(staff.map((e) => ({ orgId: orgId(), cycleId: cycle.id, employeeId: e.id }))).returning({ id: reviews.id, employeeId: reviews.employeeId });
      await logHr(tx, user, 'cycle_opened', null, { name: { from: null, to: input.name } });
      const account = new Map(staff.map((e) => [e.id, e.userId]));
      for (const r of made) {
        const userId = account.get(r.employeeId);
        if (userId) await this.notifications.notify(tx, { type: 'hr', kind: 'review_opened', hrId: r.id, userIds: [userId] });
      }
    });
    return this.cycles();
  }

  /** Nothing more can be written after that; what was finished can still be read. */
  async close(user: User, id: string) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.update(reviewCycles).set({ closedAt: new Date() }).where(and(eq(reviewCycles.id, id), inOrg(reviewCycles.orgId), isNull(reviewCycles.closedAt))).returning({ name: reviewCycles.name });
      if (!row) throw new ConflictException('That round is closed already');
      await logHr(tx, user, 'cycle_closed', null, { name: { from: null, to: row.name } });
    });
    return this.cycles();
  }

  /** How far everyone is. Ratings are left out: HR reads them in each review, and that's logged. */
  async progress(id: string) {
    const [cycle] = await this.db.select().from(reviewCycles).where(and(eq(reviewCycles.id, id), inOrg(reviewCycles.orgId)));
    if (!cycle) throw new NotFoundException('No such round');
    return { ...cycle, reviews: await this.rows(eq(reviews.cycleId, id)) };
  }

  // ---------------------------------------------------------------- reviews

  /** Someone's own, and those that are theirs to write. */
  async mine(user: User) {
    const own = await this.people.own(user);
    const [mine, team] = await Promise.all([
      own ? this.rows(eq(reviews.employeeId, own.id)) : [],
      own && own.status !== 'left' ? this.rows(and(eq(employees.managerId, own.id), isNull(reviewCycles.closedAt), ne(employees.status, 'left'))) : [],
    ]);
    return { mine, team };
  }

  async ofEmployee(user: User, ref: string) {
    return this.rows(eq(reviews.employeeId, (await this.whose(user, ref)).id));
  }

  private rows(where: SQL | undefined) {
    return this.db
      .select({
        id: reviews.id,
        cycle: reviewCycles.name,
        selfDue: reviewCycles.selfDue,
        managerDue: reviewCycles.managerDue,
        closed: sql<boolean>`${reviewCycles.closedAt} is not null`,
        selfDone: sql<boolean>`${reviews.selfDoneAt} is not null`,
        managerDone: sql<boolean>`${reviews.managerDoneAt} is not null`,
        read: sql<boolean>`${reviews.readAt} is not null`,
        employee: { number: employees.number, name: employees.name },
      })
      .from(reviews)
      .innerJoin(reviewCycles, eq(reviewCycles.id, reviews.cycleId))
      .innerJoin(employees, eq(employees.id, reviews.employeeId))
      .where(and(inOrg(reviews.orgId), where))
      .orderBy(desc(reviewCycles.createdAt), asc(employees.name))
      .limit(2000);
  }

  async findOne(user: User, id: string) {
    const { review, cycle, employee, self, writes, hr } = await this.one(user, id);
    if (hr && !self && !writes) await logHr(this.db, user, 'review_read', employee.id, { name: { from: null, to: cycle.name } });
    const read = <T>(text: string | null) => (text ? unseal<T>(text) : null);
    return {
      id,
      cycle: { name: cycle.name, fromDay: cycle.fromDay, toDay: cycle.toDay, selfDue: cycle.selfDue, managerDue: cycle.managerDue, closed: !!cycle.closedAt, selfQuestions: cycle.selfQuestions, managerQuestions: cycle.managerQuestions, ratings: cycle.ratings },
      employee: { number: employee.number, name: employee.name },
      self: self || review.selfDoneAt ? read<Written>(review.self) : null,
      selfDoneAt: review.selfDoneAt,
      manager: writes || review.managerDoneAt ? read<Written>(review.manager) : null,
      managerDoneAt: review.managerDoneAt,
      managerName: review.managerDoneAt && review.managerName,
      reply: read<string>(review.reply),
      readAt: review.readAt,
      may: { writeSelf: self && !review.selfDoneAt && !review.managerDoneAt && !cycle.closedAt, writeManager: writes && !review.managerDoneAt && !cycle.closedAt, reply: self && !!review.managerDoneAt && !review.readAt },
    };
  }

  async writeSelf(user: User, id: string, { answers, done }: SelfReviewDto) {
    const { self, cycle, employee } = await this.one(user, id);
    if (!self) throw new ForbiddenException('Only they write this part');
    this.check(answers, cycle.selfQuestions, done);
    await this.db.transaction(async (tx) => {
      const row = await this.locked(tx, id);
      if (row.selfDoneAt || row.managerDoneAt) throw new ConflictException('This part is finished already');
      await tx.update(reviews).set({ self: seal({ answers }), ...(done && { selfDoneAt: new Date() }) }).where(eq(reviews.id, id));
      if (done) await this.notifications.notify(tx, { type: 'hr', kind: 'review_to_write', hrId: id, userIds: await this.writers(employee) });
    });
    return this.findOne(user, id);
  }

  /** Finishing it shows it to the employee. It can be written without theirs, if they never do. */
  async writeManager(user: User, id: string, { answers, rating, done }: ManagerReviewDto) {
    const { writes, cycle, employee } = await this.one(user, id);
    if (!writes) throw new ForbiddenException('Their manager writes this part, or HR');
    this.check(answers, cycle.managerQuestions, done);
    if (rating !== null && !cycle.ratings.includes(rating)) throw new BadRequestException('Choose one of the ratings');
    if (done && cycle.ratings.length && rating === null) throw new BadRequestException('Choose a rating');
    await this.db.transaction(async (tx) => {
      const row = await this.locked(tx, id);
      if (row.managerDoneAt) throw new ConflictException('This part is finished already');
      await tx.update(reviews).set({ manager: seal({ answers, rating }), managerName: user.name, ...(done && { managerDoneAt: new Date() }) }).where(eq(reviews.id, id));
      if (!done) return;
      await logHr(tx, user, 'review_finished', employee.id, { name: { from: null, to: cycle.name } });
      if (employee.userId) await this.notifications.notify(tx, { type: 'hr', kind: 'review_ready', hrId: id, userIds: [employee.userId] });
    });
    return this.findOne(user, id);
  }

  /** The employee has read it, and may answer. That says they've seen it, not that they agree. */
  async read(user: User, id: string, reply: string) {
    const { self } = await this.one(user, id);
    if (!self) throw new ForbiddenException('Only they can answer it');
    const [row] = await this.db.update(reviews).set({ readAt: new Date(), reply: reply ? seal(reply) : null }).where(and(eq(reviews.id, id), isNotNull(reviews.managerDoneAt), isNull(reviews.readAt))).returning({ id: reviews.id });
    if (!row) throw new ConflictException('There’s nothing to answer, or you have already');
    return this.findOne(user, id);
  }

  /** Reminds each person once, from the day their part was due. */
  async remind(day = today()) {
    let sent = 0;
    const open = and(inOrg(reviews.orgId), isNull(reviewCycles.closedAt), ne(employees.status, 'left'), isNull(reviews.managerDoneAt));
    const due = (where: SQL | undefined) => this.db.select({ id: reviews.id, employee: employees }).from(reviews).innerJoin(reviewCycles, eq(reviewCycles.id, reviews.cycleId)).innerJoin(employees, eq(employees.id, reviews.employeeId)).where(and(open, where));
    for (const { id, employee } of await due(and(isNull(reviews.selfDoneAt), isNull(reviews.selfRemindedAt), lte(reviewCycles.selfDue, day))))
      sent += await this.once(id, 'selfRemindedAt', 'review_self_due', employee.userId ? [employee.userId] : []);
    for (const { id, employee } of await due(and(isNull(reviews.managerRemindedAt), lte(reviewCycles.managerDue, day)))) sent += await this.once(id, 'managerRemindedAt', 'review_manager_due', await this.writers(employee));
    return sent;
  }

  private once(id: string, column: 'selfRemindedAt' | 'managerRemindedAt', kind: string, userIds: string[]) {
    return this.db.transaction(async (tx) => {
      const [mine] = await tx.update(reviews).set({ [column]: new Date() }).where(and(eq(reviews.id, id), isNull(reviews[column]))).returning({ id: reviews.id });
      if (!mine || !userIds.length) return 0;
      await this.notifications.notify(tx, { type: 'hr', kind, hrId: id, userIds });
      return 1;
    });
  }

  async forMail(id: string) {
    const [row] = await this.db
      .select({ name: employees.name, cycle: reviewCycles.name, selfDue: reviewCycles.selfDue, managerDue: reviewCycles.managerDue, closedAt: reviewCycles.closedAt, selfDoneAt: reviews.selfDoneAt, managerDoneAt: reviews.managerDoneAt })
      .from(reviews)
      .innerJoin(reviewCycles, eq(reviewCycles.id, reviews.cycleId))
      .innerJoin(employees, eq(employees.id, reviews.employeeId))
      .where(and(eq(reviews.id, id), inOrg(reviews.orgId)));
    return row;
  }

  /** The manager they have now; HR for someone without one who can sign in. */
  private async writers(employee: Employee) {
    const manager = await this.managerOf(employee);
    return manager ? [manager] : hrPeople(this.db, employee.userId);
  }

  private async managerOf(employee: Employee) {
    if (!employee.managerId) return null;
    const [m] = await this.db.select({ userId: employees.userId }).from(employees).where(and(eq(employees.id, employee.managerId), ne(employees.status, 'left')));
    return m?.userId ?? null;
  }

  private check(answers: string[], questions: string[], done: boolean) {
    if (answers.length !== questions.length) throw new BadRequestException('Send one answer for each question');
    if (done && answers.some((a) => !a)) throw new BadRequestException('Answer every question first, or save it as a draft');
  }

  private async locked(tx: Parameters<Parameters<Db['transaction']>[0]>[0], id: string) {
    const [row] = await tx.select().from(reviews).where(eq(reviews.id, id)).for('update');
    if (!row) throw new NotFoundException('No such review');
    const [cycle] = await tx.select({ closedAt: reviewCycles.closedAt }).from(reviewCycles).where(eq(reviewCycles.id, row.cycleId));
    if (cycle?.closedAt) throw new ConflictException('This round is closed');
    return row;
  }

  private async one(user: User, id: string): Promise<Row & { self: boolean; hr: boolean; writes: boolean }> {
    const [row] = await this.db.select({ review: reviews, cycle: reviewCycles, employee: employees }).from(reviews).innerJoin(reviewCycles, eq(reviewCycles.id, reviews.cycleId)).innerJoin(employees, eq(employees.id, reviews.employeeId)).where(and(eq(reviews.id, id), inOrg(reviews.orgId)));
    if (!row || !(await this.whose(user, row.employee.id).catch(() => null))) throw new NotFoundException('No such review');
    const self = row.employee.userId === user.id;
    const hr = this.access.isHr(user);
    const manager = await this.managerOf(row.employee);
    return { ...row, self, hr, writes: !self && (manager ? manager === user.id : hr) };
  }
}
