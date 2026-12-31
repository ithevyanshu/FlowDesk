import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, isNull, lt, notInArray, sql, type SQL } from 'drizzle-orm';
import { AccessService } from '../../access/access.service.js';
import type { Db } from '../../database/db.js';
import { candidateNotes, candidates, departments, employees, hrDocuments, interviewers, interviews, jobOpenings, type CandidateStage } from '../../database/schema.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { inOrg, orgId } from '../../tenancy/tenant.js';
import type { User } from '../../users/user.js';
import { DocumentsService, type UploadedFile } from '../documents/documents.service.js';
import { EmployeesService } from '../employees.service.js';
import { logHr, type Tx } from '../hr-people.service.js';
import { HrSettingsService } from '../hr-settings.service.js';
import { seal, unseal } from '../private-details.js';
import { candidateSchema, type FeedbackDto, type HireDto, type InterviewDto, type OfferDto, type OpeningDto, type StageDto, type UpdateCandidateDto, type UpdateOpeningDto } from './hiring.schemas.js';

type Contact = { email: string; phone: string; source: string };
type Candidate = typeof candidates.$inferSelect;
type Opening = typeof jobOpenings.$inferSelect;
type Part = 'hr' | 'manager' | 'interviewer';
const DECIDED: CandidateStage[] = ['hired', 'rejected', 'withdrawn'];
const STAGE: Record<CandidateStage, string> = { new: 'New', screening: 'Screening', interview: 'Interviews', offer: 'Offer', hired: 'Hired', rejected: 'Turned down', withdrawn: 'Withdrew' };

/**
 * Openings and the people who apply. HR sees all of it; the hiring manager their own openings, but
 * not what's offered; an interviewer the name and CV of whoever they interview, and what they
 * themselves wrote. The history keeps no candidate's name, so deleting one leaves nothing behind.
 */
@Injectable()
export class HiringService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly access: AccessService,
    private readonly people: EmployeesService,
    private readonly settings: HrSettingsService,
    private readonly documents: DocumentsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------- openings

  /** HR's: all of them. Anyone else's: those they hire for. */
  async openings(user: User) {
    const hr = this.access.isHr(user);
    const own = await this.people.own(user);
    if (!hr && (!own || own.status === 'left')) return [];
    const n = (where: SQL) => sql<number>`count(${candidates.id}) filter (where ${where})::int`;
    return this.db
      .select({
        ...this.openingFields,
        active: n(notInArray(candidates.stage, DECIDED)),
        hired: n(eq(candidates.stage, 'hired')),
      })
      .from(jobOpenings)
      .leftJoin(departments, eq(departments.id, jobOpenings.departmentId))
      .leftJoin(employees, eq(employees.id, jobOpenings.hiringManagerId))
      .leftJoin(candidates, eq(candidates.openingId, jobOpenings.id))
      .where(and(inOrg(jobOpenings.orgId), hr ? undefined : eq(jobOpenings.hiringManagerId, own!.id)))
      .groupBy(jobOpenings.id, departments.id, employees.id)
      .orderBy(asc(jobOpenings.state), desc(jobOpenings.createdAt));
  }

  private readonly openingFields = {
    id: jobOpenings.id,
    number: jobOpenings.number,
    title: jobOpenings.title,
    departmentId: jobOpenings.departmentId,
    department: departments.name,
    location: jobOpenings.location,
    type: jobOpenings.type,
    description: jobOpenings.description,
    positions: jobOpenings.positions,
    state: jobOpenings.state,
    hiringManager: sql<{ id: string; number: string; name: string } | null>`case when ${employees.id} is null then null else json_build_object('id', ${employees.id}, 'number', ${employees.number}, 'name', ${employees.name}) end`,
  };

  async addOpening(user: User, { hiringManager, ...input }: OpeningDto) {
    const hiringManagerId = hiringManager ? await this.current(user, hiringManager) : null;
    await this.checkDepartment(input.departmentId);
    const id = await this.db.transaction(async (tx) => {
      const number = await this.settings.nextNumber(tx, 'JOB', 'openingCounter');
      const [row] = await tx.insert(jobOpenings).values({ ...input, hiringManagerId, orgId: orgId(), number }).returning({ id: jobOpenings.id });
      await logHr(tx, user, 'opening_added', null, { number: { from: null, to: number } });
      return row.id;
    });
    return this.opening(user, id);
  }

  async updateOpening(user: User, id: string, { hiringManager, ...input }: UpdateOpeningDto) {
    const { opening } = await this.openingOf(user, id);
    await this.checkDepartment(input.departmentId);
    if (input.state === 'closed') {
      const [left] = await this.db.select({ n: sql<number>`count(*)::int` }).from(candidates).where(and(eq(candidates.openingId, id), notInArray(candidates.stage, DECIDED)));
      if (left.n) throw new ConflictException(`${left.n} ${left.n === 1 ? 'candidate is' : 'candidates are'} still waiting for an answer. Decide about them first.`);
    }
    const values = { ...input, ...(hiringManager !== undefined && { hiringManagerId: hiringManager && (await this.current(user, hiringManager)) }) };
    if (Object.keys(values).length)
      await this.db.transaction(async (tx) => {
        await tx.update(jobOpenings).set(values).where(eq(jobOpenings.id, id));
        await logHr(tx, user, 'opening_changed', null, { number: { from: null, to: opening.number } });
      });
    return this.opening(user, id);
  }

  async opening(user: User, id: string) {
    await this.openingOf(user, id);
    const [opening] = await this.db.select(this.openingFields).from(jobOpenings).leftJoin(departments, eq(departments.id, jobOpenings.departmentId)).leftJoin(employees, eq(employees.id, jobOpenings.hiringManagerId)).where(eq(jobOpenings.id, id));
    const applied = await this.db.select({ id: candidates.id, name: candidates.name, stage: candidates.stage, createdAt: candidates.createdAt }).from(candidates).where(eq(candidates.openingId, id)).orderBy(asc(candidates.stage), asc(candidates.createdAt)).limit(1000);
    return { ...opening, candidates: applied };
  }

  private async checkDepartment(id: string | null | undefined) {
    if (!id) return;
    const [found] = await this.db.select({ id: departments.id }).from(departments).where(and(eq(departments.id, id), inOrg(departments.orgId)));
    if (!found) throw new BadRequestException('No such department');
  }

  /** Someone who works here now. */
  private async current(user: User, ref: string) {
    const { employee } = await this.people.open(user, ref);
    if (employee.status === 'left') throw new BadRequestException(`${employee.name} has left`);
    return employee.id;
  }

  private async openingOf(user: User, id: string): Promise<{ opening: Opening; part: 'hr' | 'manager' }> {
    const [opening] = await this.db.select().from(jobOpenings).where(and(eq(jobOpenings.id, id), inOrg(jobOpenings.orgId)));
    const part = opening && (await this.partIn(user, opening));
    if (!part) throw new NotFoundException('No such opening');
    return { opening, part };
  }

  private async partIn(user: User, opening: Opening) {
    if (this.access.isHr(user)) return 'hr' as const;
    const own = await this.people.own(user);
    return own && own.status !== 'left' && opening.hiringManagerId === own.id ? ('manager' as const) : null;
  }

  // ---------------------------------------------------------------- candidates

  async addCandidate(user: User, openingId: string, body: unknown, file: UploadedFile | undefined) {
    const { opening, part } = await this.openingOf(user, openingId);
    const parsed = candidateSchema.safeParse(body ?? {});
    if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
    if (opening.state === 'closed') throw new ConflictException('This opening is closed');
    const { name, ...contact } = parsed.data;
    const cv = file && (await this.documents.keep(file));
    try {
      const id = await this.db.transaction(async (tx) => {
        const [row] = await tx.insert(candidates).values({ orgId: orgId(), openingId, name, contact: seal(contact satisfies Contact), ...cv }).returning({ id: candidates.id });
        await this.note(tx, user, row.id, 'Added');
        const manager = part === 'hr' && opening.hiringManagerId ? await this.accounts([opening.hiringManagerId], user) : [];
        if (manager.length) await this.notifications.notify(tx, { type: 'hr', kind: 'candidate_added', hrId: row.id, userIds: manager });
        return row.id;
      });
      return this.candidate(user, id);
    } catch (e) {
      if (cv) await this.documents.discard([cv.storageKey]);
      throw e;
    }
  }

  async candidate(user: User, id: string) {
    const { candidate: c, opening, part, own } = await this.one(user, id);
    const planned = await this.db.select().from(interviews).where(eq(interviews.candidateId, id)).orderBy(asc(interviews.startsAt));
    const panel = planned.length
      ? await this.db
          .select({ interviewId: interviewers.interviewId, employeeId: interviewers.employeeId, number: employees.number, name: employees.name, verdict: interviewers.verdict, note: interviewers.note, givenAt: interviewers.givenAt })
          .from(interviewers)
          .innerJoin(employees, eq(employees.id, interviewers.employeeId))
          .where(inArray(interviewers.interviewId, planned.map((i) => i.id)))
          .orderBy(asc(employees.name))
      : [];
    const full = part !== 'interviewer';
    const notes = full ? await this.db.select({ id: candidateNotes.id, author: candidateNotes.authorName, text: candidateNotes.text, createdAt: candidateNotes.createdAt }).from(candidateNotes).where(eq(candidateNotes.candidateId, id)).orderBy(desc(candidateNotes.createdAt)) : [];
    const [hired] = c.employeeId && full ? await this.db.select({ number: employees.number }).from(employees).where(eq(employees.id, c.employeeId)) : [];
    return {
      id,
      name: c.name,
      part,
      opening: { id: opening.id, number: opening.number, title: opening.title, open: full },
      stage: c.stage,
      cv: c.fileName,
      ...(full && { contact: unseal<Contact>(c.contact), createdAt: c.createdAt, offerState: c.offerState, employee: hired?.number ?? null }),
      ...(part === 'hr' && { offer: c.offer && unseal<OfferDto>(c.offer) }),
      notes: notes.map((n) => ({ ...n, text: unseal<string>(n.text) })),
      interviews: planned
        .map((i) => ({
          id: i.id,
          startsAt: i.startsAt,
          minutes: i.minutes,
          place: i.place,
          cancelled: !!i.cancelledAt,
          mine: !i.cancelledAt && panel.some((p) => p.interviewId === i.id && p.employeeId === own?.id),
          interviewers: panel
            .filter((p) => p.interviewId === i.id && (full || p.employeeId === own?.id))
            .map((p) => ({ number: p.number, name: p.name, mine: p.employeeId === own?.id, givenAt: p.givenAt, verdict: p.verdict, note: p.note && unseal<string>(p.note) })),
        }))
        .filter((i) => full || i.interviewers.length),
    };
  }

  async updateCandidate(user: User, id: string, { name, ...input }: UpdateCandidateDto) {
    const { candidate } = await this.whole(user, id);
    await this.db.update(candidates).set({ ...(name && { name }), contact: seal({ ...unseal<Contact>(candidate.contact), ...input }) }).where(eq(candidates.id, id));
    return this.candidate(user, id);
  }

  async move(user: User, id: string, { stage, note }: StageDto) {
    const { candidate, opening, part } = await this.whole(user, id);
    if (opening.state === 'closed') throw new ConflictException('This opening is closed: open it again first');
    if (candidate.offerState && candidate.offerState !== 'declined' && part !== 'hr') throw new ForbiddenException('HR has made them an offer: ask HR');
    await this.db.transaction(async (tx) => {
      await this.change(tx, id, { stage, decidedAt: DECIDED.includes(stage) ? new Date() : null });
      await this.note(tx, user, id, `${STAGE[stage]}${note ? `: ${note}` : ''}`);
    });
    return this.candidate(user, id);
  }

  async addNote(user: User, id: string, text: string) {
    await this.whole(user, id);
    await this.note(this.db, user, id, text);
    return this.candidate(user, id);
  }

  async cv(user: User, id: string) {
    const { candidate: c } = await this.one(user, id);
    if (!c.storageKey) throw new NotFoundException('There’s no CV here');
    return { bytes: await this.documents.read(c.storageKey), fileName: c.fileName!, mimeType: c.mimeType! };
  }

  /** For good, with their CV and everything noted: also what a candidate can ask for. */
  async remove(user: User, id: string) {
    const { candidate, opening } = await this.whole(user, id);
    await this.db.transaction(async (tx) => {
      await tx.delete(candidates).where(eq(candidates.id, id));
      await logHr(tx, user, 'candidate_deleted', null, { number: { from: null, to: opening.number } });
    });
    if (candidate.storageKey) await this.documents.discard([candidate.storageKey]);
  }

  /** Deletes those turned down or withdrawn once they've been kept as long as HR said. */
  async forget(day: string) {
    const { candidateMonths } = await this.settings.get();
    if (!candidateMonths) return 0;
    const gone = await this.db
      .delete(candidates)
      .where(and(inOrg(candidates.orgId), inArray(candidates.stage, ['rejected', 'withdrawn']), lt(candidates.decidedAt, sql`${day}::date - make_interval(months => ${candidateMonths})`)))
      .returning({ key: candidates.storageKey });
    await this.documents.discard(gone.flatMap((c) => c.key ?? []));
    if (gone.length) await logHr(this.db, { id: null, name: 'FlowDesk' }, 'candidates_deleted', null, { count: { from: null, to: gone.length } });
    return gone.length;
  }

  // ---------------------------------------------------------------- interviews

  async plan(user: User, id: string, { startsAt, interviewers: refs, ...input }: InterviewDto) {
    const { candidate } = await this.whole(user, id);
    if (DECIDED.includes(candidate.stage)) throw new ConflictException(`They’re marked as ${STAGE[candidate.stage].toLowerCase()} already`);
    const ids = [...new Set(await Promise.all(refs.map((r) => this.current(user, r))))];
    await this.db.transaction(async (tx) => {
      const [row] = await tx.insert(interviews).values({ ...input, startsAt: new Date(startsAt), orgId: orgId(), candidateId: id }).returning({ id: interviews.id });
      await tx.insert(interviewers).values(ids.map((employeeId) => ({ orgId: orgId(), interviewId: row.id, employeeId })));
      if (candidate.stage === 'new' || candidate.stage === 'screening') await this.change(tx, id, { stage: 'interview' });
      const userIds = await this.accounts(ids, user);
      if (userIds.length) await this.notifications.notify(tx, { type: 'hr', kind: 'interview_planned', hrId: row.id, userIds });
    });
    return this.candidate(user, id);
  }

  async cancel(user: User, interviewId: string) {
    const [row] = await this.db.select().from(interviews).where(and(eq(interviews.id, interviewId), inOrg(interviews.orgId)));
    if (!row) throw new NotFoundException('No such interview');
    await this.whole(user, row.candidateId);
    await this.db.transaction(async (tx) => {
      const [done] = await tx.update(interviews).set({ cancelledAt: new Date() }).where(and(eq(interviews.id, interviewId), isNull(interviews.cancelledAt))).returning({ id: interviews.id });
      if (!done) throw new ConflictException('It was cancelled already');
      const panel = await tx.select({ id: interviewers.employeeId }).from(interviewers).where(eq(interviewers.interviewId, interviewId));
      const userIds = await this.accounts(panel.map((p) => p.id), user);
      if (userIds.length) await this.notifications.notify(tx, { type: 'hr', kind: 'interview_cancelled', hrId: interviewId, userIds });
    });
    return this.candidate(user, row.candidateId);
  }

  /** What someone thought, once: said before they can be swayed by the others. */
  async feedback(user: User, interviewId: string, { verdict, note }: FeedbackDto) {
    const own = await this.people.own(user);
    const [row] = own
      ? await this.db.select({ id: interviewers.id, candidateId: interviews.candidateId, startsAt: interviews.startsAt, cancelledAt: interviews.cancelledAt }).from(interviewers).innerJoin(interviews, eq(interviews.id, interviewers.interviewId)).where(and(eq(interviews.id, interviewId), inOrg(interviews.orgId), eq(interviewers.employeeId, own.id)))
      : [];
    if (!row) throw new NotFoundException('No such interview of yours');
    if (row.cancelledAt) throw new ConflictException('It was cancelled');
    if (row.startsAt > new Date()) throw new ConflictException('It hasn’t taken place yet');
    const [given] = await this.db.update(interviewers).set({ verdict, note: seal(note), givenAt: new Date() }).where(and(eq(interviewers.id, row.id), isNull(interviewers.givenAt))).returning({ id: interviewers.id });
    if (!given) throw new ConflictException('You’ve said what you thought already');
    return this.candidate(user, row.candidateId);
  }

  async myInterviews(user: User) {
    const own = await this.people.own(user);
    if (!own) return [];
    return this.db
      .select({ id: interviews.id, startsAt: interviews.startsAt, minutes: interviews.minutes, place: interviews.place, givenAt: interviewers.givenAt, candidate: { id: candidates.id, name: candidates.name }, opening: jobOpenings.title })
      .from(interviewers)
      .innerJoin(interviews, eq(interviews.id, interviewers.interviewId))
      .innerJoin(candidates, eq(candidates.id, interviews.candidateId))
      .innerJoin(jobOpenings, eq(jobOpenings.id, candidates.openingId))
      .where(and(eq(interviewers.employeeId, own.id), isNull(interviews.cancelledAt), notInArray(candidates.stage, DECIDED), sql`(${interviewers.givenAt} is null or ${interviews.startsAt} > now() - interval '30 days')`))
      .orderBy(asc(interviews.startsAt))
      .limit(200);
  }

  /** Asks once, the day after, for what an interviewer hasn't said. */
  async remind(day: string) {
    const due = await this.db
      .select({ id: interviewers.id, interviewId: interviews.id, userId: employees.userId })
      .from(interviewers)
      .innerJoin(interviews, eq(interviews.id, interviewers.interviewId))
      .innerJoin(candidates, eq(candidates.id, interviews.candidateId))
      .innerJoin(employees, eq(employees.id, interviewers.employeeId))
      .where(and(inOrg(interviews.orgId), isNull(interviews.cancelledAt), isNull(interviewers.givenAt), isNull(interviewers.remindedAt), notInArray(candidates.stage, DECIDED), lt(interviews.startsAt, sql`${day}::date`)));
    for (const { id, interviewId, userId } of due)
      await this.db.transaction(async (tx) => {
        const [mine] = await tx.update(interviewers).set({ remindedAt: new Date() }).where(and(eq(interviewers.id, id), isNull(interviewers.remindedAt))).returning({ id: interviewers.id });
        if (mine && userId) await this.notifications.notify(tx, { type: 'hr', kind: 'feedback_due', hrId: interviewId, userIds: [userId] });
      });
    return due.length;
  }

  // ---------------------------------------------------------------- offers and hiring, HR only

  async offer(user: User, id: string, input: OfferDto) {
    const { opening } = await this.whole(user, id);
    if (opening.state === 'closed') throw new ConflictException('This opening is closed: open it again first');
    await this.db.transaction(async (tx) => {
      await this.change(tx, id, { offer: seal(input), offerState: 'made', stage: 'offer', decidedAt: null });
      await this.note(tx, user, id, 'Offer made');
      await logHr(tx, user, 'offer_made', null, { number: { from: null, to: opening.number } });
    });
    return this.candidate(user, id);
  }

  async answerOffer(user: User, id: string, accepted: boolean) {
    await this.whole(user, id);
    await this.db.transaction(async (tx) => {
      const now = await this.locked(tx, id);
      if (now.offerState !== 'made' || now.stage !== 'offer') throw new ConflictException('There’s no offer waiting for an answer');
      await tx.update(candidates).set(accepted ? { offerState: 'accepted' } : { offerState: 'declined', stage: 'withdrawn', decidedAt: new Date() }).where(eq(candidates.id, id));
      await this.note(tx, user, id, accepted ? 'Accepted the offer' : 'Declined the offer');
    });
    return this.candidate(user, id);
  }

  /** Makes them an employee. Their CV moves to their record. */
  async hire(user: User, id: string, { joinedOn, manager }: HireDto) {
    const { candidate, opening } = await this.whole(user, id);
    if (candidate.offerState !== 'accepted') throw new ConflictException('They haven’t accepted an offer yet');
    const [boss] = manager === undefined && opening.hiringManagerId ? await this.db.select({ number: employees.number, status: employees.status }).from(employees).where(eq(employees.id, opening.hiringManagerId)) : [];
    const made = await this.people.create(user, { name: candidate.name, jobTitle: opening.title, departmentId: opening.departmentId, location: opening.location, type: opening.type, joinedOn, manager: manager ?? (boss && boss.status !== 'left' ? boss.number : null) }, async (tx, employeeId) => {
      const now = await this.locked(tx, id);
      if (now.stage === 'hired') throw new ConflictException('They were hired already');
      if (now.storageKey)
        await tx.insert(hrDocuments).values({ orgId: orgId(), employeeId, kind: 'other', name: 'CV', shared: false, fileName: now.fileName!, mimeType: now.mimeType!, size: now.size!, storageKey: now.storageKey, uploadedById: user.id, uploadedByName: user.name });
      await tx.update(candidates).set({ stage: 'hired', decidedAt: new Date(), employeeId, storageKey: null, fileName: null, mimeType: null, size: null }).where(eq(candidates.id, id));
      await this.note(tx, user, id, 'Hired');
      await logHr(tx, user, 'candidate_hired', employeeId, { number: { from: null, to: opening.number } });
    });
    return { number: made.number };
  }

  // ---------------------------------------------------------------- for emails

  async interviewForMail(id: string) {
    const [row] = await this.db.select({ startsAt: interviews.startsAt, minutes: interviews.minutes, place: interviews.place, cancelledAt: interviews.cancelledAt, candidateId: candidates.id, name: candidates.name, opening: jobOpenings.title }).from(interviews).innerJoin(candidates, eq(candidates.id, interviews.candidateId)).innerJoin(jobOpenings, eq(jobOpenings.id, candidates.openingId)).where(and(eq(interviews.id, id), inOrg(interviews.orgId)));
    return row;
  }

  async candidateForMail(id: string) {
    const [row] = await this.db.select({ name: candidates.name, opening: jobOpenings.title }).from(candidates).innerJoin(jobOpenings, eq(jobOpenings.id, candidates.openingId)).where(and(eq(candidates.id, id), inOrg(candidates.orgId)));
    return row;
  }

  // ---------------------------------------------------------------- shared

  private note(tx: Pick<Db, 'insert'>, user: User, candidateId: string, text: string) {
    return tx.insert(candidateNotes).values({ orgId: orgId(), candidateId, authorName: user.name, text: seal(text) });
  }

  private async locked(tx: Tx, id: string) {
    const [row] = await tx.select().from(candidates).where(eq(candidates.id, id)).for('update');
    if (!row) throw new NotFoundException('No such candidate');
    return row;
  }

  private async change(tx: Tx, id: string, values: Partial<Candidate>) {
    const now = await this.locked(tx, id);
    if (now.stage === 'hired') throw new ConflictException('They were hired already');
    // Turned down, or back to an earlier step: an offer that's out no longer stands.
    await tx.update(candidates).set({ ...(values.stage && values.stage !== 'offer' && { offer: null, offerState: null }), ...values }).where(eq(candidates.id, id));
  }

  private async accounts(ids: string[], besides: User) {
    if (!ids.length) return [];
    const rows = await this.db.select({ userId: employees.userId }).from(employees).where(inArray(employees.id, ids));
    return rows.flatMap((r) => (r.userId && r.userId !== besides.id ? [r.userId] : []));
  }

  /** For what an interviewer may not do. */
  private async whole(user: User, id: string) {
    const found = await this.one(user, id);
    if (found.part === 'interviewer') throw new ForbiddenException('The hiring manager and HR do that');
    return found;
  }

  private async one(user: User, id: string): Promise<{ candidate: Candidate; opening: Opening; part: Part; own: { id: string } | null }> {
    const [row] = await this.db.select({ candidate: candidates, opening: jobOpenings }).from(candidates).innerJoin(jobOpenings, eq(jobOpenings.id, candidates.openingId)).where(and(eq(candidates.id, id), inOrg(candidates.orgId)));
    const own = await this.people.own(user);
    let part: Part | null = row ? await this.partIn(user, row.opening) : null;
    if (row && !part && own && own.status !== 'left') {
      const [asked] = await this.db.select({ id: interviewers.id }).from(interviewers).innerJoin(interviews, eq(interviews.id, interviewers.interviewId)).where(and(eq(interviews.candidateId, id), eq(interviewers.employeeId, own.id), isNull(interviews.cancelledAt))).limit(1);
      // Once it's decided, they've no more reason to open it.
      if (asked && !DECIDED.includes(row.candidate.stage)) part = 'interviewer';
    }
    if (!row || !part) throw new NotFoundException('No such candidate');
    return { ...row, part, own };
  }
}
