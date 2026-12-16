import { Module } from '@nestjs/common';
import { TicketPolicy } from './ticket.policy.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';

@Module({
  controllers: [TicketsController],
  providers: [TicketsService, TicketPolicy],
})
export class TicketsModule {}
