import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { OpenToCustomers } from '../access/customer-access.js';
import type { User } from '../users/user.js';
import {
  cancelSchema,
  createTicketSchema,
  listTicketsSchema,
  linkSchema,
  mergeSchema,
  affectedSchema,
  type AffectedDto,
  type CancelDto,
  type MergeDto,
  ticketRefSchema,
  transitionSchema,
  type LinkDto,
  updateTicketSchema,
  type CreateTicketDto,
  type ListTicketsQuery,
  type TransitionDto,
  type UpdateTicketDto,
} from './tickets.schemas.js';
import { TicketsService } from './tickets.service.js';
import { TicketCancelService } from './ticket-cancel.service.js';
import { TicketLinksService } from './ticket-links.service.js';
import { TicketMergeService } from './ticket-merge.service.js';
import { RateLimit } from '../rate-limits/rate-limit.decorator.js';

/** Every signed-in user may call these; TicketsService checks TicketPolicy per ticket. */
@Controller('tickets')
@Can.Anyone()
export class TicketsController {
  constructor(
    private readonly ticketsService: TicketsService,
    private readonly links: TicketLinksService,
    private readonly merges: TicketMergeService,
    private readonly cancels: TicketCancelService,
  ) {}

  @Post()
  @OpenToCustomers()
  @RateLimit('records')
  create(@CurrentUser() user: User, @Body({ schema: createTicketSchema }) body: CreateTicketDto) {
    return this.ticketsService.create(user, body);
  }

  @Get()
  @OpenToCustomers()
  findAll(@CurrentUser() user: User, @Query({ schema: listTicketsSchema }) query: ListTicketsQuery) {
    return this.ticketsService.findAll(user, query);
  }

  @Get(':ref')
  @OpenToCustomers()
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
  @OpenToCustomers()
  @HttpCode(200)
  transition(
    @CurrentUser() user: User,
    @Param('ref', { schema: ticketRefSchema }) ref: string,
    @Body({ schema: transitionSchema }) body: TransitionDto,
  ) {
    return this.ticketsService.transition(user, ref, body);
  }

  /** The person who raised it calls it off, before it's resolved. */
  @Post(':ref/cancel')
  @OpenToCustomers()
  @HttpCode(200)
  cancel(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string, @Body({ schema: cancelSchema }) body: CancelDto) {
    return this.cancels.cancel(user, ref, body);
  }

  /** Makes another ticket this one's parent (replacing any it had). */
  @Put(':ref/parent')
  setParent(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string, @Body({ schema: linkSchema }) body: LinkDto) {
    return this.links.setParent(user, ref, body.ticket);
  }

  @Delete(':ref/parent')
  removeParent(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string) {
    return this.links.removeParent(user, ref);
  }

  /** Adds a child: the other ticket's parent becomes this one. Returns this ticket. */
  @Post(':ref/children')
  @HttpCode(200)
  async addChild(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string, @Body({ schema: linkSchema }) body: LinkDto) {
    await this.links.setParent(user, body.ticket, ref);
    return this.ticketsService.findOne(user, ref);
  }

  @Delete(':ref/children/:child')
  removeChild(
    @CurrentUser() user: User,
    @Param('ref', { schema: ticketRefSchema }) ref: string,
    @Param('child', { schema: ticketRefSchema }) child: string,
  ) {
    return this.links.removeChild(user, ref, child);
  }

  /** Closes this ticket as a duplicate of another. Returns the one that stays. */
  @Post(':ref/merge')
  @HttpCode(200)
  merge(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string, @Body({ schema: mergeSchema }) body: MergeDto) {
    return this.merges.merge(user, ref, body.into);
  }

  /** Someone else the ticket affects: they can follow it and reply. */
  @Post(':ref/affected')
  @HttpCode(200)
  addAffected(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string, @Body({ schema: affectedSchema }) body: AffectedDto) {
    return this.merges.addAffected(user, ref, body.userId);
  }

  @Delete(':ref/affected/:userId')
  removeAffected(
    @CurrentUser() user: User,
    @Param('ref', { schema: ticketRefSchema }) ref: string,
    @Param('userId', { schema: z.uuid() }) userId: string,
  ) {
    return this.merges.removeAffected(user, ref, userId);
  }

  @Get(':ref/activity')
  activity(@CurrentUser() user: User, @Param('ref', { schema: ticketRefSchema }) ref: string) {
    return this.ticketsService.activity(user, ref);
  }
}
