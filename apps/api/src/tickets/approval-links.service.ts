import { BadRequestException, ConflictException, GoneException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { approvals, catalogItems, organisations, tickets } from '../database/schema.js';
import { withOrg } from '../tenancy/tenant.js';
import { UsersRepository } from '../users/users.repository.js';
import { readApprovalLink, type ApprovalLink } from './approval-links.js';
import { decisionSchema } from './approvals.schemas.js';
import { ApprovalsService } from './approvals.service.js';

/** Why a link can't be used; the page offers signing in instead. */
const CLOSED = {
  invalid: 'Open the request in FlowDesk instead.',
  expired: 'This link has expired: it works for 7 days. Sign in to decide.',
  decided: 'This approval has already been decided.',
};

/**
 * Approving and rejecting from an email, without signing in. The signed link stands in for the
 * sign-in of one person, for one decision; everything else is the approvals service's, as in the
 * app. Opening a link only shows the request: email scanners open links, and must decide nothing.
 */
@Injectable()
export class ApprovalLinksService {
  private readonly logger = new Logger(ApprovalLinksService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly users: UsersRepository,
    private readonly approvals: ApprovalsService,
  ) {}

  /** What the link is for, or why it no longer works. Changes nothing. */
  async view(token: string) {
    const { link, state, row } = await this.look(token);
    this.log('opened', state, link, row);
    if (state === 'invalid' || !link || !row) return { state: 'invalid' as const, message: CLOSED.invalid };
    // After it's decided or expired the link shows no more than the request's number.
    if (state !== 'open') return { state, number: row.number, message: CLOSED[state] };
    const [detail] = await this.db
      .select({
        title: tickets.title,
        description: tickets.description,
        priority: tickets.priority,
        formData: tickets.formData,
        item: catalogItems.name,
        fields: catalogItems.formFields,
        requester: sql<string>`(select name from users where id = ${tickets.requesterId})`,
        workspace: sql<string>`coalesce(${organisations.brandName}, ${organisations.name})`,
        steps: sql<number>`(select count(*)::int from ${approvals} a where a.ticket_id = ${tickets.id})`,
      })
      .from(tickets)
      .innerJoin(organisations, eq(organisations.id, tickets.orgId))
      .leftJoin(catalogItems, eq(catalogItems.id, tickets.catalogItemId))
      .where(eq(tickets.id, row.ticketId));
    const { formData, fields, ...request } = detail;
    const answers = Object.entries((formData ?? {}) as Record<string, unknown>)
      .filter(([, v]) => v !== '' && v !== null && v !== undefined)
      .map(([k, v]) => ({
        label: fields?.find((f) => f.key === k)?.label ?? k,
        value: typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v),
      }));
    return {
      state,
      decision: link.decision,
      approver: row.approver,
      expiresAt: link.expiresAt,
      request: { number: row.number, step: row.step, answers, ...request },
    };
  }

  /** Makes the one decision the link is for, as its approver. */
  async decide(token: string, comment?: string) {
    const { link, state, row } = await this.look(token);
    if (state !== 'open' || !link || !row) {
      this.log('refused', state, link, row);
      if (state === 'expired') throw new GoneException({ message: CLOSED.expired, state, number: row?.number });
      if (state === 'decided') throw new ConflictException({ message: CLOSED.decided, state, number: row?.number });
      throw new NotFoundException({ message: CLOSED.invalid, state: 'invalid' });
    }
    // The same rules as in the app: rejecting needs a reason.
    const decision = decisionSchema.safeParse({ decision: link.decision, comment });
    if (!decision.success) throw new BadRequestException(decision.error.issues[0].message);
    await withOrg(row.orgId, async () => {
      const user = await this.users.findById(link.approverId);
      if (!user) throw new NotFoundException({ message: CLOSED.invalid, state: 'invalid' });
      await this.approvals.decide(user, row.ticketId, decision.data, link.approvalId);
    });
    this.log('decided', state, link, row);
    return { state: 'done' as const, decision: link.decision, number: row.number };
  }

  private async look(token: string) {
    const link = readApprovalLink(token);
    const [row] = link
      ? await this.db
          .select({
            orgId: tickets.orgId,
            ticketId: tickets.id,
            number: tickets.number,
            status: tickets.status,
            step: approvals.step,
            approval: approvals.state,
            approverId: approvals.approverId,
            approver: sql<string>`(select name from users where id = ${approvals.approverId} and active)`,
          })
          .from(approvals)
          .innerJoin(tickets, eq(tickets.id, approvals.ticketId))
          .where(eq(approvals.id, link.approvalId))
      : [];
    // The approver may have left, or been replaced on this step, since the email.
    if (!link || !row?.approver || row.approverId !== link.approverId) return { link, row, state: 'invalid' as const };
    if (row.approval !== 'pending' || row.status !== 'pending_approval') return { link, row, state: 'decided' as const };
    return { link, row, state: link.expiresAt.getTime() <= Date.now() ? ('expired' as const) : ('open' as const) };
  }

  /** Every use is in the system log, never with the token itself. */
  private log(what: string, state: string, link: ApprovalLink | null, row?: { number: string }) {
    this.logger.log(`Approval link ${what}: ${row?.number ?? 'unknown request'}, ${link ? `${link.decision} by ${link.approverId}` : 'bad signature'}, ${state}`);
  }
}
