import { Body, Controller, Get, Header, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { OpenToCustomers } from '../access/customer-access.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';
import type { User } from '../users/user.js';
import { askSchema, type AskDto } from './activities.schemas.js';
import { CrmPortalPolicy } from './crm.policies.js';
import { CrmPortalService } from './crm-portal.service.js';

/** The customer's side of the CRM. Tickets have a portal of their own. */
@Controller('crm-portal')
@Can(CrmPortalPolicy, 'use')
export class CrmPortalController {
  constructor(private readonly portal: CrmPortalService) {}

  @Get()
  @OpenToCustomers()
  @Header('Cache-Control', 'no-store')
  home(@CurrentUser() user: User) {
    return this.portal.home(user);
  }

  @Post('requests')
  @OpenToCustomers()
  @RateLimit('records')
  ask(@CurrentUser() user: User, @Body({ schema: askSchema }) body: AskDto) {
    return this.portal.ask(user, body);
  }
}
