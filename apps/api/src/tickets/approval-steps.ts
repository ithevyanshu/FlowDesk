import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, gte, type SQL } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { approvals, users } from '../database/schema.js';
import type { DecisionDto } from './approvals.schemas.js';

/** What is being approved: a service request or a change. */
export type ApprovalSubject = { ticketId: string } | { changeId: string };

const about = (subject: ApprovalSubject): SQL => ('ticketId' in subject ? eq(approvals.ticketId, subject.ticketId) : eq(approvals.changeId, subject.changeId));

/**
 * The approvals kept on a request or a change: who decides, what they said and when. The rules for
 * what a decision leads to belong to each kind of record.
 */
@Injectable()
export class ApprovalSteps {
  constructor(@InjectDrizzle() private readonly db: Db) {}

  list(subject: ApprovalSubject) {
    return this.db
      .select({
        id: approvals.id,
        step: approvals.step,
        state: approvals.state,
        comment: approvals.comment,
        decidedAt: approvals.decidedAt,
        approver: { id: users.id, name: users.name },
      })
      .from(approvals)
      .innerJoin(users, eq(users.id, approvals.approverId))
      .where(about(subject))
      .orderBy(asc(approvals.step), asc(users.name));
  }

  /** Saves one person's decision, once: a second one at the same moment gets 409. */
  async record(tx: Pick<Db, 'update'>, id: string, { decision, comment }: DecisionDto, now: Date) {
    const decided = await tx
      .update(approvals)
      .set({ state: decision === 'approve' ? 'approved' : 'rejected', comment: comment || null, decidedAt: now })
      .where(and(eq(approvals.id, id), eq(approvals.state, 'pending')))
      .returning({ id: approvals.id });
    if (!decided.length) throw new ConflictException('This step was decided meanwhile; reload and try again');
  }

  /** The decisions no longer needed. */
  skipPending(tx: Pick<Db, 'update'>, subject: ApprovalSubject, fromStep = 0) {
    return tx
      .update(approvals)
      .set({ state: 'skipped' })
      .where(and(about(subject), gte(approvals.step, fromStep), eq(approvals.state, 'pending')));
  }
}
