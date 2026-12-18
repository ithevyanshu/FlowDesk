import { Module } from '@nestjs/common';
import { ProblemsModule } from '../problems/problems.module.js';
import { RoutingModule } from '../routing/routing.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { ChangeApprovalsService } from './change-approvals.service.js';
import { ChangePolicy } from './change.policy.js';
import { ChangeSetupService } from './change-setup.service.js';
import { ChangesController, ChangeSetupController } from './changes.controller.js';
import { ChangesService } from './changes.service.js';

@Module({
  imports: [TicketsModule, ProblemsModule, RoutingModule],
  controllers: [ChangeSetupController, ChangesController],
  providers: [ChangesService, ChangeApprovalsService, ChangeSetupService, ChangePolicy],
  exports: [ChangesService, ChangeApprovalsService, ChangeSetupService],
})
export class ChangesModule {}
