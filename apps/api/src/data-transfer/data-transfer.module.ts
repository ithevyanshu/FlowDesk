import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { FieldsModule } from '../fields/fields.module.js';
import { KbModule } from '../kb/kb.module.js';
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
    RoutingModule,
    KbModule,
  ],
  controllers: [DataTransferController],
  providers: [ExportService, ImportService],
})
export class DataTransferModule {}
