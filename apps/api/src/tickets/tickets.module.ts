import { Module } from '@nestjs/common';
import { RoutingModule } from '../routing/routing.module.js';
import { CommentsController } from './comments.controller.js';
import { CommentsService } from './comments.service.js';
import { TicketPolicy } from './ticket.policy.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';

@Module({
  imports: [RoutingModule],
  controllers: [TicketsController, CommentsController],
  providers: [TicketsService, CommentsService, TicketPolicy],
})
export class TicketsModule {}
