import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { User } from '../users/user.js';
import { decisionSchema, type DecisionDto } from './approvals.schemas.js';
import { ApprovalsService } from './approvals.service.js';
import { ticketRefSchema } from './tickets.schemas.js';

/** Anyone may ask; ApprovalsService checks TicketPolicy per request. */
@Controller()
@Can.Anyone()
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  /** The caller's inbox: requests whose next step is theirs. */
  @Get('approvals')
  inbox(@CurrentUser() user: User) {
    return this.approvalsService.inbox(user);
  }

  @Get('tickets/:ref/approvals')
  chain(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string) {
    return this.approvalsService.chain(user, ref);
  }

  @Post('tickets/:ref/approvals')
  @HttpCode(200)
  decide(
    @CurrentUser() user: User,
    @Param('ref', { schema: ticketRefSchema }) ref: string,
    @Body({ schema: decisionSchema }) body: DecisionDto,
  ) {
    return this.approvalsService.decide(user, ref, body);
  }
}
