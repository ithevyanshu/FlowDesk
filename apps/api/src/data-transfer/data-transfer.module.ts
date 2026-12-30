import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { FieldsModule } from '../fields/fields.module.js';
import { KbModule } from '../kb/kb.module.js';
import { TimeModule } from '../time/time.module.js';
import { AssetsModule } from '../assets/assets.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { CrmModule } from '../crm/crm.module.js';
import { ChangesModule } from '../changes/changes.module.js';
import { ProblemsModule } from '../problems/problems.module.js';
import { RoutingModule } from '../routing/routing.module.js';
import { SubtasksModule } from '../subtasks/subtasks.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { DataTransferController } from './data-transfer.controller.js';
import { ExportService } from './export.service.js';
import { ImportService } from './import.service.js';

/** Moving rows in and out of FlowDesk as files: CSV, XML and JSON exports, CSV and XML imports (docs/design/instance-transfer.md). */
@Module({
  imports: [
    AccessModule,
    FieldsModule,
    TicketsModule,
    SubtasksModule,
    ProblemsModule,
    ChangesModule,
    AssetsModule,
    CrmModule,
    BillingModule,
    TimeModule,
    RoutingModule,
    KbModule,
  ],
  controllers: [DataTransferController],
  providers: [ExportService, ImportService],
  exports: [ExportService],
})
export class DataTransferModule {}
