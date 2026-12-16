import { Module } from '@nestjs/common';
import { RoutingModule } from '../routing/routing.module.js';
import { TicketPolicy } from './ticket.policy.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';

@Module({
  imports: [RoutingModule],
  controllers: [TicketsController],
  providers: [TicketsService, TicketPolicy],
})
export class TicketsModule {}
