import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { User } from '../users/user.js';
import { SlaDefinitionsService } from './sla-definitions.service.js';
import { SlaPolicy } from './sla.policy.js';
import {
  listTicketSlasSchema,
  slaDefinitionSchema,
  slaIdSchema,
  updateSlaDefinitionSchema,
  type ListTicketSlasQuery,
  type SlaDefinitionDto,
  type UpdateSlaDefinitionDto,
} from './sla.schemas.js';

@Controller()
export class SlaController {
  constructor(private readonly definitions: SlaDefinitionsService) {}

  @Get('sla-definitions')
  @Can(SlaPolicy, 'view')
  list(@CurrentUser() user: User) {
    return this.definitions.list(user);
  }

  @Get('sla-definitions/:id')
  @Can(SlaPolicy, 'view')
  get(@CurrentUser() user: User, @Param('id', { schema: slaIdSchema }) id: string) {
    return this.definitions.get(user, id);
  }

  @Post('sla-definitions')
  @Can(SlaPolicy, 'create')
  create(@CurrentUser() user: User, @Body({ schema: slaDefinitionSchema }) body: SlaDefinitionDto) {
    return this.definitions.create(user, body);
  }

  @Patch('sla-definitions/:id')
  @Can(SlaPolicy, 'manage')
  update(@CurrentUser() user: User, @Param('id', { schema: slaIdSchema }) id: string, @Body({ schema: updateSlaDefinitionSchema }) body: UpdateSlaDefinitionDto) {
    return this.definitions.update(user, id, body);
  }

  /** Business-hours calendars a definition can count in. */
  @Get('business-calendars')
  @Can(SlaPolicy, 'view')
  calendars() {
    return this.definitions.calendars();
  }

  @Get('ticket-slas')
  @Can(SlaPolicy, 'view')
  ticketSlas(@CurrentUser() user: User, @Query({ schema: listTicketSlasSchema }) query: ListTicketSlasQuery) {
    return this.definitions.ticketSlas(user, query);
  }
}
