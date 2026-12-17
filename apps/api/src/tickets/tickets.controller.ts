import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { User } from '../users/user.js';
import {
  createTicketSchema,
  listTicketsSchema,
  ticketRefSchema,
  transitionSchema,
  updateTicketSchema,
  type CreateTicketDto,
  type ListTicketsQuery,
  type TransitionDto,
  type UpdateTicketDto,
} from './tickets.schemas.js';
import { TicketsService } from './tickets.service.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

/** Every signed-in user may call these; TicketsService checks TicketPolicy per ticket. */
@Controller('tickets')
@Can.Anyone()
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @Post()
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: createTicketSchema }) body: CreateTicketDto) {
    return this.ticketsService.create(user, body);
  }

  @Get()
  findAll(@CurrentUser() user: User, @Query({ schema: listTicketsSchema }) query: ListTicketsQuery) {
    return this.ticketsService.findAll(user, query);
  }

  @Get(':ref')
  findOne(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string) {
    return this.ticketsService.findOne(user, ref);
  }

  @Patch(':ref')
  update(
    @CurrentUser() user: User,
    @Param('ref', { schema: ticketRefSchema }) ref: string,
    @Body({ schema: updateTicketSchema }) body: UpdateTicketDto,
  ) {
    return this.ticketsService.update(user, ref, body);
  }

  @Post(':ref/transitions')
  @HttpCode(200)
  transition(
    @CurrentUser() user: User,
    @Param('ref', { schema: ticketRefSchema }) ref: string,
    @Body({ schema: transitionSchema }) body: TransitionDto,
  ) {
    return this.ticketsService.transition(user, ref, body);
  }

  @Get(':ref/activity')
  activity(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string) {
    return this.ticketsService.activity(user, ref);
  }
}
