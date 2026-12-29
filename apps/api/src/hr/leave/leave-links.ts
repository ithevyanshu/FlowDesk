import { Body, ConflictException, Controller, ForbiddenException, Get, GoneException, Header, HttpCode, Injectable, Logger, NotFoundException, Param, Post } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { z } from 'zod';
import { RateLimit } from '../../rate-limits/rate-limit.decorator.js';
import { withOrg } from '../../tenancy/tenant.js';
import { LINK_DAYS, readApprovalLink, signApprovalLink } from '../../tickets/approval-links.js';
import { UsersRepository } from '../../users/users.repository.js';
import { appUrl } from '../../notifications/layout.js';
import { LeaveService } from './leave.service.js';

const CLOSED = {
  invalid: 'Open your team’s leave in FlowDesk instead.',
  expired: 'This link has expired: it works for 7 days. Sign in to decide.',
  decided: 'This request has already been decided or cancelled.',
};

/** The Approve and Decline buttons for one person, on one request. None when the server can't sign them. */
export function leaveActions(requestId: string, userId: string) {
  const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
  const url = (decision: 'approve' | 'reject') => {
    const token = signApprovalLink({ approvalId: requestId, approverId: userId, decision, expiresAt }, 'leave');
    return token && `${appUrl()}/leave-approval/${token}`;
  };
  const [approve, decline] = [url('approve'), url('reject')];
  return approve && decline ? [{ url: approve, label: 'Approve' }, { url: decline, label: 'Decline', quiet: true }] : [];
}

/** Deciding leave from an email. As with approvals: opening a link decides nothing, and it works for one person and one answer. */
@Injectable()
export class LeaveLinksService {
  private readonly logger = new Logger(LeaveLinksService.name);

  constructor(
    private readonly users: UsersRepository,
    private readonly leave: LeaveService,
  ) {}

  async view(token: string) {
    const { state, link, user, request } = await this.look(token);
    this.logger.log(`Leave link opened: ${request?.number ?? 'unknown request'}, ${state}`);
    if (state === 'invalid' || !link || !request || !user) return { state: 'invalid' as const, message: CLOSED.invalid };
    if (state !== 'open') return { state, number: request.number, message: CLOSED[state] };
    const { number, employee, type, fromDay, toDay, halfStart, halfEnd, days, alsoAway } = request;
    return { state, decision: link.decision === 'approve' ? 'approve' : 'decline', approver: user.name, request: { number, name: employee.name, type, fromDay, toDay, halfStart, halfEnd, days, alsoAway } };
  }

  async decide(token: string, note: string) {
    const { state, link, user, request } = await this.look(token);
    if (state === 'expired') throw new GoneException({ message: CLOSED.expired, state });
    if (state === 'decided') throw new ConflictException({ message: CLOSED.decided, state });
    if (state !== 'open' || !link || !user || !request) throw new NotFoundException({ message: CLOSED.invalid, state: 'invalid' });
    const decision = link.decision === 'approve' ? ('approve' as const) : ('decline' as const);
    await withOrg(user.orgId, () => this.leave.decide(user, request.id, { decision, note }));
    this.logger.log(`Leave link decided: ${request.number}, ${decision}`);
    return { state: 'done' as const, decision, number: request.number };
  }

  private async look(token: string) {
    const link = readApprovalLink(token, 'leave');
    const user = link && (await this.users.findById(link.approverId));
    // Asked as that person, so what they may no longer decide, their link doesn't either.
    const request = link && user && (await withOrg(user.orgId, () => this.leave.toDecide(user, link.approvalId)).catch((e) => {
      if (e instanceof NotFoundException || e instanceof ForbiddenException) return null;
      throw e;
    }));
    if (!link || !user || !request) return { state: 'invalid' as const, link, user, request: null };
    const state = request.state !== 'pending' ? ('decided' as const) : link.expiresAt.getTime() <= Date.now() ? ('expired' as const) : ('open' as const);
    return { state, link, user, request };
  }
}

const token = { schema: z.string().regex(/^[\w-]{20,200}$/) };
const answerSchema = z.object({ note: z.string().trim().max(2000).default('') }).strict();

@Public()
@Controller('leave-links')
export class LeaveLinksController {
  constructor(private readonly links: LeaveLinksService) {}

  @Get(':token')
  @Header('Cache-Control', 'no-store')
  @RateLimit('links')
  view(@Param('token', token) value: string) {
    return this.links.view(value);
  }

  @Post(':token')
  @HttpCode(200)
  @RateLimit('links')
  decide(@Param('token', token) value: string, @Body({ schema: answerSchema }) body: { note: string }) {
    return this.links.decide(value, body.note);
  }
}
