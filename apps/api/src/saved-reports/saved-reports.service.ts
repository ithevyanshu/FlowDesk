import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, eq, inArray, lte, or, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { savedReports, users } from '../database/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ReportMailSource, type ReportMailContent } from '../notifications/report.mail.js';
import { inOrg, orgId, withOrg } from '../tenancy/tenant.js';
import { hasRole, usesDesk, type User } from '../users/user.js';
import { nextRun } from './next-run.js';
import { ReportRunner } from './report-runner.service.js';
import type { ReportDto } from './saved-reports.schemas.js';

type Row = typeof savedReports.$inferSelect;
const MOST_EACH = 100;
/** Rows an email holds; the page has the rest. */
const EMAIL_ROWS = 50;
const EMAIL_COLUMNS = 8;

/** Reports people make, keep, share and have emailed. Everything in one is run as the person reading it. */
@Injectable()
export class SavedReportsService implements OnModuleInit {
  private readonly logger = new Logger(SavedReportsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly runner: ReportRunner,
    private readonly notifications: NotificationsService,
    private readonly mail: ReportMailSource,
  ) {}

  onModuleInit() {
    this.mail.compose = (id, person) => withOrg(person.orgId, () => this.compose(id, person as User));
  }

  async list(user: User) {
    const rows = await this.db
      .select({ report: savedReports, owner: users.name })
      .from(savedReports)
      .innerJoin(users, eq(users.id, savedReports.ownerId))
      .where(and(inOrg(savedReports.orgId), or(eq(savedReports.ownerId, user.id), eq(savedReports.shared, true), sent(user.id))))
      .orderBy(asc(sql`lower(${savedReports.name})`));
    return rows.map(({ report, owner }) => this.shape(user, report, owner));
  }

  async get(user: User, id: string) {
    const { report, owner } = await this.open(user, id);
    return this.shape(user, report, owner);
  }

  /** People who can be sent a report. */
  people() {
    return this.db
      .select({ id: users.id, name: users.name, roles: users.roles })
      .from(users)
      .where(and(inOrg(users.orgId), eq(users.active, true)))
      .orderBy(asc(users.name))
      .then((all) => all.filter(usesDesk).map(({ id, name }) => ({ id, name })));
  }

  async create(user: User, input: ReportDto) {
    await this.check(user, input);
    const id = await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`saved-reports:${user.id}`}, 0))`);
      const [{ n }] = await tx.select({ n: count() }).from(savedReports).where(eq(savedReports.ownerId, user.id));
      if (n >= MOST_EACH) throw new ConflictException(`You have ${MOST_EACH} reports. Delete one first`);
      const [row] = await tx
        .insert(savedReports)
        .values({ ...input, orgId: orgId(), ownerId: user.id, nextRunAt: input.schedule && nextRun(input.schedule, new Date()) })
        .returning({ id: savedReports.id });
      return row.id;
    });
    return this.get(user, id);
  }

  async update(user: User, id: string, input: ReportDto) {
    const { report, ownerActive } = await this.open(user, id);
    this.mayChange(user, report);
    await this.check(user, input);
    await this.db
      .update(savedReports)
      .set({ ...input, nextRunAt: input.schedule && nextRun(input.schedule, new Date()), lastError: null, ...(!ownerActive && { ownerId: user.id }) })
      .where(eq(savedReports.id, id));
    return this.get(user, id);
  }

  async remove(user: User, id: string) {
    const { report } = await this.open(user, id);
    this.mayChange(user, report);
    await this.db.delete(savedReports).where(eq(savedReports.id, id));
  }

  /** Stops the emails to one person: themself. */
  async leave(user: User, id: string) {
    const { report } = await this.open(user, id);
    if (!report.schedule?.userIds.includes(user.id)) return;
    await this.db.transaction(async (tx) => {
      const [now] = await tx.select().from(savedReports).where(eq(savedReports.id, id)).for('update');
      if (!now?.schedule) return;
      const userIds = now.schedule.userIds.filter((u) => u !== user.id);
      await tx
        .update(savedReports)
        .set(userIds.length ? { schedule: { ...now.schedule, userIds } } : { schedule: null, nextRunAt: null })
        .where(eq(savedReports.id, id));
    });
  }

  async run(user: User, id: string) {
    const { report } = await this.open(user, id);
    return this.runner.run(user, report.definition);
  }

  async csv(user: User, id: string) {
    const { report } = await this.open(user, id);
    return { name: report.name, body: await this.runner.csv(user, report.definition) };
  }

  /** Emails it now, to the person asking alone. */
  async sendToMe(user: User, id: string) {
    const { report } = await this.open(user, id);
    await this.runner.run(user, report.definition, 1);
    await this.db.transaction((tx) => this.notifications.notify(tx, { type: 'report', reportId: id, userIds: [user.id] }));
  }

  /** Every report whose time has come. Each is claimed first, so it goes once however many servers look. */
  async sendDue(now = new Date()) {
    const due = await this.db
      .select({ report: savedReports, owner: users })
      .from(savedReports)
      .innerJoin(users, eq(users.id, savedReports.ownerId))
      .where(lte(savedReports.nextRunAt, now))
      .orderBy(asc(savedReports.nextRunAt))
      .limit(100);
    let sentOut = 0;
    for (const { report, owner } of due) {
      try {
        if (await withOrg(report.orgId, () => this.sendOne(report, owner, now))) sentOut++;
      } catch (e) {
        this.logger.error(`Report ${report.id} not sent`, e instanceof Error ? e.stack : String(e));
      }
    }
    return { due: due.length, sent: sentOut };
  }

  private async sendOne(report: Row, owner: typeof users.$inferSelect, now: Date) {
    const { schedule } = report;
    let problem: string | null = null;
    if (!owner.active || !usesDesk(owner)) problem = `${owner.name}, whose report it is, doesn’t work here any more. An admin can save it again to take it over`;
    else
      try {
        // Told on the report itself rather than in an email nobody expects.
        await this.runner.run(owner as User, report.definition, 1);
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        problem = e.message;
      }
    return this.db.transaction(async (tx) => {
      const claimed = await tx
        .update(savedReports)
        .set({ nextRunAt: schedule && nextRun(schedule, now), lastError: problem, ...(!problem && { lastSentAt: now }), updatedAt: sql`${savedReports.updatedAt}` })
        .where(and(eq(savedReports.id, report.id), eq(savedReports.nextRunAt, report.nextRunAt!)))
        .returning({ id: savedReports.id });
      if (!claimed.length || problem || !schedule) return false;
      await this.notifications.notify(tx, { type: 'report', reportId: report.id, userIds: schedule.userIds });
      return true;
    });
  }

  /** The email for one person, or null when the report isn't theirs to open or its records aren't. */
  private async compose(id: string, person: User): Promise<ReportMailContent | null> {
    try {
      const { report } = await this.open(person, id);
      const result = await this.runner.run(person, report.definition, EMAIL_ROWS);
      const head = { subject: report.name, path: `/reports/${id}` };
      if (!result.total) return { ...head, lines: [`${report.name}: there are no records to show this time.`] };
      const records = `${result.total.toLocaleString('en-IN')} ${result.total === 1 ? 'record' : 'records'}`;
      if (result.kind === 'summary') {
        const rows = result.rows.slice(0, EMAIL_ROWS);
        const counted = report.definition.measure === 'count';
        return {
          ...head,
          lines: [`${report.name}: ${records}${counted ? '' : `. ${result.measure}: ${result.value.toLocaleString('en-IN')}`}.`],
          table: { columns: counted ? [result.by, 'Records'] : [result.by, 'Records', result.measure], rows: rows.map((r) => (counted ? [r.label, r.count] : [r.label, r.count, r.value])) },
        };
      }
      const columns = result.columns.slice(0, EMAIL_COLUMNS);
      const cut = result.total > result.rows.length || result.columns.length > columns.length;
      return {
        ...head,
        lines: [`${report.name}: ${records}${cut ? '. This is the start of it; the page has everything' : ''}.`],
        table: { columns: columns.map((c) => c.label), rows: result.rows.map((r) => columns.map((c, i) => this.runner.said(r.cells[i], c.kind))) },
      };
    } catch (e) {
      if (e instanceof HttpException) return null;
      throw e;
    }
  }

  /** The people named can be sent it, and it runs for whoever saves it. */
  private async check(user: User, input: ReportDto) {
    await this.runner.run(user, input.definition, 1);
    if (!input.schedule) return;
    const wanted = [...new Set(input.schedule.userIds)];
    const found = await this.db
      .select({ id: users.id, roles: users.roles })
      .from(users)
      .where(and(inOrg(users.orgId), eq(users.active, true), inArray(users.id, wanted)));
    if (found.filter(usesDesk).length < wanted.length) throw new BadRequestException('A report can only be sent to people who work here');
  }

  private async open(user: User, id: string) {
    const [row] = await this.db
      .select({ report: savedReports, owner: users.name, ownerActive: users.active })
      .from(savedReports)
      .innerJoin(users, eq(users.id, savedReports.ownerId))
      .where(and(inOrg(savedReports.orgId), eq(savedReports.id, id), or(eq(savedReports.ownerId, user.id), eq(savedReports.shared, true), sent(user.id))));
    if (!row || !usesDesk(user)) throw new NotFoundException('No such report');
    return row;
  }

  private mayChange(user: User, report: Row) {
    if (!this.changes(user, report)) throw new ForbiddenException('Only the person who made it, or an admin, can change it');
  }

  private changes(user: User, report: Row) {
    return report.ownerId === user.id || (report.shared && hasRole(user, 'admin'));
  }

  private shape(user: User, { orgId: _, ...report }: Row, owner: string) {
    const canChange = this.changes(user, report as Row);
    return { ...report, schedule: canChange ? report.schedule : null, owner, mine: report.ownerId === user.id, canChange, sentToMe: !!report.schedule?.userIds.includes(user.id) };
  }
}

/** Reports this person is sent. */
const sent = (userId: string) => sql`${savedReports.schedule} -> 'userIds' ? ${userId}`;
