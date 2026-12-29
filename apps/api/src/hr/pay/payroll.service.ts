import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import type { Db } from '../../database/db.js';
import { employeePrivate, employees, payComponents, payExtras, payRates, payRuns, paySlips, salaries } from '../../database/schema.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { inOrg, orgId } from '../../tenancy/tenant.js';
import type { User } from '../../users/user.js';
import { monthOf } from '../attendance/attendance.service.js';
import { EmployeesService } from '../employees.service.js';
import { logHr, type Tx } from '../hr-people.service.js';
import { seal, unseal, type PrivateDetails } from '../private-details.js';
import { PayInputsService } from './pay-inputs.service.js';
import { calculate, monthsBetween, taxYear, type Extra, type PayResult, type Rates, type SalaryTerms } from './pay-math.js';
import type { ComponentDto, ExtraDto, PAY_REPORTS, RateDto, SalaryDto } from './pay.schemas.js';

/** What's kept of a payslip: the figures, and who it was for as they were then. */
export interface SlipData extends PayResult {
  number: string;
  name: string;
  jobTitle: string;
  department: string | null;
  unpaidLeave: number;
  absent: number;
}

/**
 * Working out pay. Only HR and, once a run is finished, the person paid see any of it. Amounts are
 * stored encrypted and never written to the log. FlowDesk prepares the figures: it pays nobody and
 * files nothing.
 */
@Injectable()
export class PayrollService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly people: EmployeesService,
    private readonly inputs: PayInputsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- parts of pay

  components() {
    return this.db.select().from(payComponents).where(inOrg(payComponents.orgId)).orderBy(asc(payComponents.kind), asc(payComponents.createdAt));
  }

  async saveComponent(user: User, input: ComponentDto, id?: string) {
    const [same] = await this.db.select({ id: payComponents.id }).from(payComponents).where(and(inOrg(payComponents.orgId), sql`lower(${payComponents.name}) = lower(${input.name})`));
    if (same && same.id !== id) throw new ConflictException('There’s a part of pay with that name already');
    await this.db.transaction(async (tx) => {
      if (id) {
        const [row] = await tx.update(payComponents).set(input).where(and(eq(payComponents.id, id), inOrg(payComponents.orgId))).returning({ id: payComponents.id });
        if (!row) throw new NotFoundException('No such part of pay');
      } else await tx.insert(payComponents).values({ ...input, orgId: orgId() });
      await logHr(tx, user, id ? 'pay_component_changed' : 'pay_component_added', null, { name: { from: null, to: input.name } });
    });
    return this.components();
  }

  // ---------------------------------------------------------------- rates

  rates() {
    return this.db.select().from(payRates).where(inOrg(payRates.orgId)).orderBy(asc(payRates.kind), asc(payRates.name), desc(payRates.startsOn));
  }

  async addRate(user: User, { startsOn, name, data }: RateDto) {
    await this.db.transaction(async (tx) => {
      const made = await tx.insert(payRates).values({ orgId: orgId(), kind: data.kind, name, startsOn, data, addedByName: user.name }).onConflictDoNothing().returning({ id: payRates.id });
      if (!made.length) throw new ConflictException('There’s a rate starting that day already: remove it first');
      await logHr(tx, user, 'pay_rate_added', null, { [`${data.kind}${name && ` ${name}`}`]: { from: null, to: startsOn } });
    });
    return this.rates();
  }

  /** Months already finished keep the figures they were worked out with. */
  async removeRate(user: User, id: string) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.delete(payRates).where(and(eq(payRates.id, id), inOrg(payRates.orgId))).returning();
      if (!row) throw new NotFoundException('No such rate');
      await logHr(tx, user, 'pay_rate_removed', null, { [`${row.kind}${row.name && ` ${row.name}`}`]: { from: row.startsOn, to: null } });
    });
    return this.rates();
  }

  /** The rates in force on a day: the latest of each that has started. */
  private async ratesOn(day: string): Promise<Rates> {
    const found = await this.db.selectDistinctOn([payRates.kind, payRates.name]).from(payRates).where(and(inOrg(payRates.orgId), lte(payRates.startsOn, day))).orderBy(payRates.kind, payRates.name, desc(payRates.startsOn));
    const of = (kind: string) => found.filter((r) => r.kind === kind).map((r) => ({ name: r.name, data: r.data }));
    return { pf: of('pf'), esi: of('esi'), professional_tax: of('professional_tax'), income_tax: of('income_tax') } as Rates;
  }

  // ---------------------------------------------------------------- what someone is paid

  /** Their pay now and before. HR opening someone's is in their history, as with private details. */
  async salary(user: User, ref: string) {
    const { employee, level } = await this.people.open(user, ref);
    if (level !== 'hr' && level !== 'self') throw new ForbiddenException('Only the employee and HR see pay');
    if (employee.userId !== user.id) await logHr(this.db, user, 'pay_opened', employee.id);
    const [rows, components] = await Promise.all([this.db.select().from(salaries).where(eq(salaries.employeeId, employee.id)).orderBy(desc(salaries.startsOn)), this.components()]);
    return { components, history: rows.map((r) => ({ id: r.id, startsOn: r.startsOn, addedBy: r.addedByName, ...unseal<SalaryTerms>(r.data) })) };
  }

  async setSalary(user: User, ref: string, { startsOn, ...terms }: SalaryDto) {
    const { employee } = await this.people.open(user, ref);
    if (employee.userId === user.id) throw new ForbiddenException('Someone else in HR sets your pay');
    const known = new Set((await this.components()).map((c) => c.id));
    if (Object.keys(terms.amounts).some((id) => !known.has(id))) throw new BadRequestException('One of the parts of pay is no longer here: open the page again');
    if (!Object.values(terms.amounts).some((n) => n > 0)) throw new BadRequestException('Enter at least one amount');
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const [done] = await tx.select({ month: payRuns.month }).from(payRuns).where(and(inOrg(payRuns.orgId), eq(payRuns.state, 'finished'), gte(payRuns.month, startsOn.slice(0, 7)))).orderBy(desc(payRuns.month)).limit(1);
      if (done) throw new ConflictException('A month from then on is finished already. Start the change later, and add the difference to a coming month.');
      const data = seal(terms);
      await tx.insert(salaries).values({ orgId: orgId(), employeeId: employee.id, startsOn, data, addedByName: user.name }).onConflictDoUpdate({ target: [salaries.employeeId, salaries.startsOn], set: { data, addedByName: user.name } });
      await logHr(tx, user, 'pay_changed', employee.id, { from: { from: null, to: startsOn } });
    });
    return this.salary(user, employee.id);
  }

  // ---------------------------------------------------------------- a month's run

  runs() {
    return this.db
      .select({ id: payRuns.id, month: payRuns.month, state: payRuns.state, finishedAt: payRuns.finishedAt, finishedBy: payRuns.finishedByName, people: sql<number>`(select count(*)::int from ${paySlips} s where s.run_id = ${payRuns.id})` })
      .from(payRuns)
      .where(inOrg(payRuns.orgId))
      .orderBy(desc(payRuns.month));
  }

  async start(user: User, month: string) {
    const id = await this.db.transaction(async (tx) => {
      await this.lock(tx);
      await this.checkOrder(tx, month);
      const [run] = await tx.insert(payRuns).values({ orgId: orgId(), month }).onConflictDoNothing().returning({ id: payRuns.id });
      if (!run) throw new ConflictException('That month has been started already');
      await logHr(tx, user, 'pay_run_started', null, { month: { from: null, to: month } });
      return run.id;
    });
    return this.recalculate(id);
  }

  /** Tax for the year builds on the months before, so they're finished in order. */
  private async checkOrder(tx: Tx, month: string) {
    const [later] = await tx.select({ month: payRuns.month }).from(payRuns).where(and(inOrg(payRuns.orgId), eq(payRuns.state, 'finished'), gte(payRuns.month, month))).limit(1);
    if (later) throw new ConflictException(`${later.month} is finished already, so nothing before it can change`);
  }

  /** Works a draft out again, from leave, attendance, pay and rates as they are now. */
  async recalculate(id: string) {
    const run = await this.run(id);
    if (run.state !== 'draft') throw new ConflictException('That month is finished');
    const slips = await this.work(run);
    await this.db.transaction(async (tx) => {
      const [still] = await tx.select({ state: payRuns.state }).from(payRuns).where(eq(payRuns.id, id)).for('update');
      if (still?.state !== 'draft') throw new ConflictException('That month is finished');
      await tx.delete(paySlips).where(eq(paySlips.runId, id));
      const rows = slips.map(({ employeeId, data }) => ({ orgId: orgId(), runId: id, employeeId, data: seal(data) }));
      for (let i = 0; i < rows.length; i += 200) await tx.insert(paySlips).values(rows.slice(i, i + 200));
      await tx.update(payRuns).set({ calculatedAt: new Date() }).where(eq(payRuns.id, id));
    });
    return this.open(id);
  }

  private async work({ id, month: of }: { id: string; month: string }): Promise<{ employeeId: string; data: SlipData }[]> {
    const run = { month: of };
    const { to } = monthOf(run.month);
    const year = taxYear(run.month);
    const month = await this.inputs.month(run.month);
    const ids = month.people.map((p) => p.id);
    const [components, rates, pay, extras, earlier] = await Promise.all([
      this.components(),
      this.ratesOn(to),
      ids.length ? this.db.selectDistinctOn([salaries.employeeId]).from(salaries).where(and(inArray(salaries.employeeId, ids), lte(salaries.startsOn, to))).orderBy(salaries.employeeId, desc(salaries.startsOn)) : [],
      this.db.select().from(payExtras).where(eq(payExtras.runId, id)),
      this.db.select({ employeeId: paySlips.employeeId, data: paySlips.data }).from(paySlips).innerJoin(payRuns, eq(payRuns.id, paySlips.runId)).where(and(inOrg(payRuns.orgId), eq(payRuns.state, 'finished'), gte(payRuns.month, year.from), lt(payRuns.month, run.month))),
    ]);
    const terms = new Map(pay.map((p) => [p.employeeId, { ...unseal<SalaryTerms>(p.data), startsOn: p.startsOn }]));
    const soFar = new Map<string, { taxable: number; tax: number }>();
    for (const e of earlier) {
      const { taxable, tax } = unseal<SlipData>(e.data);
      const s = soFar.get(e.employeeId) ?? { taxable: 0, tax: 0 };
      soFar.set(e.employeeId, { taxable: s.taxable + taxable, tax: s.tax + tax });
    }
    return month.people.flatMap((p) => {
      const kept = terms.get(p.id);
      if (!kept) return [];
      // Pay from before FlowDesk counts only in the tax year it was entered for.
      const old = taxYear(kept.startsOn.slice(0, 7)).from !== year.from;
      const theirs = old ? { ...kept, earlierIncome: 0, earlierTax: 0 } : kept;
      const last = p.lastWorkingDay && p.lastWorkingDay.slice(0, 7) >= run.month && p.lastWorkingDay.slice(0, 7) < year.to ? monthsBetween(run.month, p.lastWorkingDay.slice(0, 7)) : year.monthsLeft;
      const result = calculate({
        month: Number(run.month.slice(5)),
        daysInMonth: month.days,
        daysPaid: p.daysToPay,
        components: components.filter((c) => c.active || theirs.amounts[c.id]),
        terms: theirs,
        extras: extras.filter((x) => x.employeeId === p.id).map((x) => unseal<Extra>(x.data)),
        rates,
        soFar: soFar.get(p.id) ?? { taxable: 0, tax: 0 },
        monthsLeft: last,
      });
      if (old && theirs.yearlyDeductions) result.warnings.push('Their tax-saving deductions were accepted in an earlier tax year: check them, and save their pay again');
      const data: SlipData = { ...result, number: p.number, name: p.name, jobTitle: p.jobTitle, department: p.department, unpaidLeave: p.unpaidLeave, absent: p.absent };
      return [{ employeeId: p.id, data }];
    });
  }

  /** The whole month, for HR: opening it is opening everyone's pay, so it's logged. */
  async openRun(user: User, id: string) {
    const run = await this.run(id);
    await logHr(this.db, user, 'pay_run_opened', null, { month: { from: null, to: run.month } });
    return this.open(id);
  }

  private async open(id: string) {
    const run = await this.run(id);
    const [slips, extras, month] = await Promise.all([this.slips(id), this.db.select({ id: payExtras.id, employeeId: payExtras.employeeId, data: payExtras.data, number: employees.number, name: employees.name }).from(payExtras).innerJoin(employees, eq(employees.id, payExtras.employeeId)).where(eq(payExtras.runId, id)).orderBy(asc(payExtras.createdAt)), run.state === 'draft' ? this.inputs.month(run.month) : null]);
    const paid = new Set(slips.map((s) => s.employeeId));
    const sum = (of: (s: SlipData) => number) => Math.round(slips.reduce((t, s) => t + of(s), 0) * 100) / 100;
    return {
      id: run.id,
      month: run.month,
      state: run.state,
      calculatedAt: run.calculatedAt,
      finishedAt: run.finishedAt,
      finishedBy: run.finishedByName,
      slips: slips.map(({ employeeId: _id, ...s }) => s),
      extras: extras.map((x) => ({ id: x.id, employee: { number: x.number, name: x.name }, ...unseal<Extra>(x.data) })),
      /** Working this month, and nobody has entered what they're paid. */
      withoutPay: month?.people.filter((p) => !paid.has(p.id)).map((p) => ({ number: p.number, name: p.name })) ?? [],
      totals: { gross: sum((s) => s.gross), net: sum((s) => s.net), tax: sum((s) => s.tax), employer: sum((s) => s.employer.reduce((t, l) => t + l.amount, 0)) },
    };
  }

  private async slips(runId: string) {
    const rows = await this.db.select({ id: paySlips.id, employeeId: paySlips.employeeId, data: paySlips.data }).from(paySlips).where(eq(paySlips.runId, runId));
    return rows.map((r) => ({ id: r.id, employeeId: r.employeeId, ...unseal<SlipData>(r.data) })).sort((a, b) => a.number.localeCompare(b.number));
  }

  async addExtra(user: User, runId: string, { employee: ref, ...extra }: ExtraDto) {
    const run = await this.run(runId);
    if (run.state !== 'draft') throw new ConflictException('That month is finished: add it to the next one');
    const { employee } = await this.people.open(user, ref);
    if (employee.userId === user.id) throw new ForbiddenException('Someone else in HR changes your pay');
    if (!(await this.inputs.month(run.month)).people.some((p) => p.id === employee.id)) throw new BadRequestException(`${employee.name} doesn’t work here in that month`);
    await this.db.transaction(async (tx) => {
      await tx.insert(payExtras).values({ orgId: orgId(), runId, employeeId: employee.id, data: seal(extra satisfies Extra) });
      await logHr(tx, user, 'pay_extra_added', employee.id, { month: { from: null, to: run.month } });
    });
    return this.recalculate(runId);
  }

  async removeExtra(user: User, runId: string, id: string) {
    const run = await this.run(runId);
    if (run.state !== 'draft') throw new ConflictException('That month is finished');
    const [extra] = await this.db.select().from(payExtras).where(and(eq(payExtras.id, id), eq(payExtras.runId, runId)));
    if (!extra) throw new NotFoundException('No such line');
    const { employee } = await this.people.open(user, extra.employeeId);
    if (employee.userId === user.id) throw new ForbiddenException('Someone else in HR changes your pay');
    await this.db.transaction(async (tx) => {
      await tx.delete(payExtras).where(eq(payExtras.id, id));
      await logHr(tx, user, 'pay_extra_removed', employee.id, { month: { from: run.month, to: null } });
    });
    return this.recalculate(runId);
  }

  /** Locks the month as it was last worked out, and lets each person see theirs. */
  async finish(user: User, id: string) {
    // What's locked is what HR looked at: if anything behind it changed since, they look again.
    const draft = await this.run(id);
    if (draft.state === 'draft') {
      const plain = (of: { employeeId: string; data: SlipData }[]) => JSON.stringify(of.map(({ employeeId, data }) => [employeeId, data]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
      const kept = await this.db.select({ employeeId: paySlips.employeeId, data: paySlips.data }).from(paySlips).where(eq(paySlips.runId, id));
      if (plain(kept.map((k) => ({ employeeId: k.employeeId, data: unseal<SlipData>(k.data) }))) !== plain(await this.work(draft))) {
        await this.recalculate(id);
        throw new ConflictException('Leave, attendance, pay or a rate changed since this was worked out. It has been worked out again: check it, then finish.');
      }
    }
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const [run] = await tx.select().from(payRuns).where(and(eq(payRuns.id, id), inOrg(payRuns.orgId))).for('update');
      if (!run) throw new NotFoundException('No such month');
      if (run.state !== 'draft') throw new ConflictException('That month is finished already');
      await this.checkOrder(tx, run.month);
      const [before] = await tx.select({ month: payRuns.month }).from(payRuns).where(and(inOrg(payRuns.orgId), eq(payRuns.state, 'draft'), lt(payRuns.month, run.month))).limit(1);
      if (before) throw new ConflictException(`Finish or discard ${before.month} first`);
      const slips = await tx.select({ id: paySlips.id, data: paySlips.data, userId: employees.userId }).from(paySlips).innerJoin(employees, eq(employees.id, paySlips.employeeId)).where(eq(paySlips.runId, id));
      if (!slips.length) throw new BadRequestException('Nobody is paid in it yet');
      const negative = slips.map((s) => unseal<SlipData>(s.data)).find((s) => s.net < 0);
      if (negative) throw new BadRequestException(`${negative.name} would be paid less than nothing: change their deductions first`);
      await tx.update(payRuns).set({ state: 'finished', finishedAt: new Date(), finishedByName: user.name }).where(eq(payRuns.id, id));
      await logHr(tx, user, 'pay_run_finished', null, { month: { from: null, to: run.month } });
      for (const s of slips) if (s.userId) await this.notifications.notify(tx, { type: 'hr', kind: 'pay_ready', hrId: s.id, userIds: [s.userId] });
    });
    return this.open(id);
  }

  async discard(user: User, id: string) {
    await this.db.transaction(async (tx) => {
      const [row] = await tx.delete(payRuns).where(and(eq(payRuns.id, id), inOrg(payRuns.orgId), eq(payRuns.state, 'draft'))).returning({ month: payRuns.month });
      if (!row) throw new ConflictException('Only a month that isn’t finished can be discarded');
      await logHr(tx, user, 'pay_run_discarded', null, { month: { from: row.month, to: null } });
    });
  }

  // ---------------------------------------------------------------- payslips

  /** The payslips someone has had from here, newest first. Drafts are HR's alone. */
  async mine(user: User) {
    const own = await this.people.own(user);
    if (!own) return [];
    const rows = await this.db.select({ id: paySlips.id, month: payRuns.month, data: paySlips.data }).from(paySlips).innerJoin(payRuns, eq(payRuns.id, paySlips.runId)).where(and(eq(paySlips.employeeId, own.id), eq(payRuns.state, 'finished'))).orderBy(desc(payRuns.month));
    return rows.map((r) => ({ id: r.id, month: r.month, net: unseal<SlipData>(r.data).net }));
  }

  async slip(user: User, id: string) {
    const [row] = await this.db.select({ id: paySlips.id, employeeId: paySlips.employeeId, data: paySlips.data, month: payRuns.month, state: payRuns.state, finishedAt: payRuns.finishedAt }).from(paySlips).innerJoin(payRuns, eq(payRuns.id, paySlips.runId)).where(and(eq(paySlips.id, id), inOrg(paySlips.orgId)));
    if (!row) throw new NotFoundException('No such payslip');
    const { employee, level } = await this.people.open(user, row.employeeId).catch(() => ({ employee: null, level: 'colleague' as const }));
    if (!employee || (level !== 'hr' && (level !== 'self' || row.state !== 'finished'))) throw new NotFoundException('No such payslip');
    if (employee.userId !== user.id) await logHr(this.db, user, 'pay_opened', employee.id);
    const { warnings, ...data } = unseal<SlipData>(row.data);
    return { id: row.id, month: row.month, state: row.state, finishedAt: row.finishedAt, joinedOn: employee.joinedOn, ...data, warnings: level === 'hr' ? warnings : [] };
  }

  /** For the email that says it's there. */
  async slipMonth(id: string) {
    const [row] = await this.db.select({ month: payRuns.month }).from(paySlips).innerJoin(payRuns, eq(payRuns.id, paySlips.runId)).where(and(eq(paySlips.id, id), inOrg(paySlips.orgId), eq(payRuns.state, 'finished')));
    return row?.month;
  }

  // ---------------------------------------------------------------- figures to file and pay with

  async report(user: User, runId: string, kind: (typeof PAY_REPORTS)[number]) {
    const run = await this.run(runId);
    const slips = await this.slips(runId);
    const kept = kind === 'register' || !slips.length ? [] : await this.db.select().from(employeePrivate).where(inArray(employeePrivate.employeeId, slips.map((s) => s.employeeId)));
    const details = new Map(kept.map((k) => [k.employeeId, unseal<PrivateDetails>(k.data)]));
    const used = slips.filter((s) => (kind === 'pf' ? s.pf : kind === 'esi' ? s.esi : kind === 'professional-tax' ? s.professionalTax : kind === 'bank' ? s.net > 0 : true));
    await this.db.transaction(async (tx) => {
      await logHr(tx, user, 'pay_report_taken', null, { [kind]: { from: null, to: run.month } });
      if (kind !== 'register') for (const s of used) if (details.has(s.employeeId)) await logHr(tx, user, 'private_opened', s.employeeId);
    });
    const rows = used.map((s) => {
      const d = details.get(s.employeeId) ?? {};
      const who = { number: s.number, name: s.name };
      switch (kind) {
        case 'pf':
          return { ...who, uan: d.uan, gross: s.gross, wage: s.pf!.wage, employee: s.pf!.employee, pension: s.pf!.pension, employer: Math.round((s.pf!.employer - s.pf!.pension) * 100) / 100, unpaidDays: s.unpaidLeave };
        case 'esi':
          return { ...who, esiNumber: d.esiNumber, days: s.daysPaid, wage: s.esi!.wage, employee: s.esi!.employee, employer: s.esi!.employer };
        case 'professional-tax':
          return { ...who, rate: s.professionalTax!.name, gross: s.gross, amount: s.professionalTax!.amount };
        case 'income-tax':
          return { ...who, pan: d.pan, taxable: s.taxable, tax: s.tax };
        case 'bank':
          return { ...who, bankHolder: d.bankHolder, bankName: d.bankName, bankAccount: d.bankAccount, bankIfsc: d.bankIfsc, net: s.net };
        default:
          return { ...who, days: s.daysPaid, ...Object.fromEntries(s.earnings.map((l) => [`+${l.name}`, l.amount])), gross: s.gross, ...Object.fromEntries(s.deductions.map((l) => [`-${l.name}`, l.amount])), net: s.net, ...Object.fromEntries(s.employer.map((l) => [`*${l.name}`, l.amount])) };
      }
    });
    return { month: run.month, state: run.state, rows };
  }

  private async run(id: string) {
    const [run] = await this.db.select().from(payRuns).where(and(eq(payRuns.id, id), inOrg(payRuns.orgId)));
    if (!run) throw new NotFoundException('No such month');
    return run;
  }

  /** One change to what's paid at a time. */
  private lock(tx: Tx) {
    return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`payroll:${orgId()}`}))`);
  }
}
