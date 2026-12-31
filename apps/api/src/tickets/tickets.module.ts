import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CustomersModule } from '../crm/customers.module.js';
import { RoutingModule } from '../routing/routing.module.js';
import { SlaModule } from '../sla/sla.module.js';
import { ApprovalLinksController } from './approval-links.controller.js';
import { ApprovalLinksService } from './approval-links.service.js';
import { ApprovalSteps } from './approval-steps.js';
import { ApprovalsController } from './approvals.controller.js';
import { ApprovalsService } from './approvals.service.js';
import { CommentsController } from './comments.controller.js';
import { CommentsService } from './comments.service.js';
import { TicketPolicy } from './ticket.policy.js';
import { UsersModule } from '../users/users.module.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';
import { TicketCancelService } from './ticket-cancel.service.js';
import { TicketLinksService } from './ticket-links.service.js';
import { TicketMergeService } from './ticket-merge.service.js';

@Module({
  imports: [RoutingModule, CatalogModule, CustomersModule, SlaModule, UsersModule],
  controllers: [TicketsController, CommentsController, ApprovalsController, ApprovalLinksController],
  providers: [TicketsService, TicketLinksService, TicketMergeService, TicketCancelService, CommentsService, ApprovalsService, ApprovalLinksService, ApprovalSteps, TicketPolicy],
  exports: [TicketsService, TicketMergeService, CommentsService, ApprovalsService, ApprovalSteps],
})
export class TicketsModule {}
