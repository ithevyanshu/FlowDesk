import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { changes } from '../database/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ApprovalSteps } from '../tickets/approval-steps.js';
import type { DecisionDto } from '../tickets/approvals.schemas.js';
import type { User } from '../users/user.js';
import { boardApproved } from './change-workflow.js';
import { ChangeSetupService } from './change-setup.service.js';
import { ChangesService } from './changes.service.js';

/**
 * A board's decision on a change. Everyone on the board is asked at once; one rejection sends the
 * change back to Assess, and enough approvals schedule it. Each time it's asked is a new round.
 */
@Injectable()
export class ChangeApprovalsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly steps: ApprovalSteps,
    private readonly changesService: ChangesService,
    private readonly setup: ChangeSetupService,
    private readonly notifications: NotificationsService,
  ) {}

  /** The latest round, how many approvals it takes, and whether the caller still decides. */
  async chain(user: User, ref: string) {
    const change = await this.changesService.findOne(user, ref);
    const all = await this.steps.list({ changeId: change.id });
    const round = Math.max(0, ...all.map((s) => s.step));
    const steps = all.filter((s) => s.step === round);
    const canDecide = change.status === 'authorize' && steps.some((s) => s.approver.id === user.id && s.state === 'pending');
    return { steps, canDecide, needed: steps.length ? Math.min(await this.needed(change.type), steps.length) : 0, round };
  }

  async decide(user: User, ref: string, decision: DecisionDto) {
    const change = await this.changesService.findOne(user, ref);
    const now = new Date();
    await this.db.transaction(async (tx) => {
      // One decision at a time, so two last approvals can't each miss the other.
      const [row] = await tx.select({ status: changes.status, type: changes.type }).from(changes).where(eq(changes.id, change.id)).for('update');
      if (row.status !== 'authorize') throw new ConflictException('This change is not waiting for approval');
      const all = await this.steps.list({ changeId: change.id });
      const round = all.filter((s) => s.step === Math.max(...all.map((x) => x.step)));
      const mine = round.find((s) => s.approver.id === user.id);
      if (!mine) throw new ForbiddenException('You are not on the board for this change');
      if (mine.state !== 'pending') throw new ConflictException('You have decided already');
      await this.steps.record(tx, mine.id, decision, now);
      const note = decision.comment || null;
      await this.changesService.audit(tx, change.id, user.id, decision.decision === 'approve' ? 'approved' : 'rejected', note ? { comment: { from: null, to: note } } : undefined);

      if (decision.decision === 'reject') {
        await this.steps.skipPending(tx, { changeId: change.id });
        await this.changesService.move(tx, change.id, 'authorize', 'assess', user.id);
        await this.notifications.notify(tx, { type: 'change_decided', changeId: change.id, actorId: user.id, approved: false, note });
      } else if (boardApproved(round.filter((s) => s.state === 'approved').length + 1, round.length, await this.needed(row.type))) {
        await this.steps.skipPending(tx, { changeId: change.id });
        await this.changesService.move(tx, change.id, 'authorize', 'scheduled', user.id);
        await this.notifications.notify(tx, { type: 'change_decided', changeId: change.id, actorId: user.id, approved: true, note });
      }
    });
    return this.chain(user, change.id);
  }

  private async needed(type: string) {
    const s = await this.setup.settings();
    return (type === 'emergency' ? s.emergencyApprovals : s.boardApprovals) ?? Infinity;
  }
}
