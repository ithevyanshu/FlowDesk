import { Module } from '@nestjs/common';
import { KbModule } from '../kb/kb.module.js';
import { AssetsModule } from '../assets/assets.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { CrmModule } from '../crm/crm.module.js';
import { ChangesModule } from '../changes/changes.module.js';
import { ProblemsModule } from '../problems/problems.module.js';
import { SubtasksModule } from '../subtasks/subtasks.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { SearchController } from './search.controller.js';
import { SearchService } from './search.service.js';

@Module({
  imports: [TicketsModule, SubtasksModule, ProblemsModule, ChangesModule, AssetsModule, CrmModule, BillingModule, KbModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
