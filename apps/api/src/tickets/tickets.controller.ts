import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { User } from '../users/user.js';
import {
  createTicketSchema,
  listTicketsSchema,
  ticketRefSchema,
  type CreateTicketDto,
  type ListTicketsQuery,
} from './tickets.schemas.js';
import { TicketsService } from './tickets.service.js';

/** Every signed-in user may call these; TicketsService checks TicketPolicy per ticket. */
@Controller('tickets')
@Can.Anyone()
export class TicketsController {
  constructor(private readonly ticketsService: TicketsService) {}

  @Post()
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
}
