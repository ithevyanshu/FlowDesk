import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { RoutingModule } from '../routing/routing.module.js';
import { SlaModule } from '../sla/sla.module.js';
import { ApprovalsController } from './approvals.controller.js';
import { ApprovalsService } from './approvals.service.js';
import { CommentsController } from './comments.controller.js';
import { CommentsService } from './comments.service.js';
import { TicketPolicy } from './ticket.policy.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';
import { TicketLinksService } from './ticket-links.service.js';

@Module({
  imports: [RoutingModule, CatalogModule, SlaModule],
  controllers: [TicketsController, CommentsController, ApprovalsController],
  providers: [TicketsService, TicketLinksService, CommentsService, ApprovalsService, TicketPolicy],
  exports: [TicketsService, CommentsService],
})
export class TicketsModule {}
