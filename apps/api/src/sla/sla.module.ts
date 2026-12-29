import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { CustomersModule } from '../crm/customers.module.js';
import { SLA_QUEUE, SlaProcessor, SlaScheduler } from './sla.jobs.js';
import { SlaDefinitionsService } from './sla-definitions.service.js';
import { SlaController } from './sla.controller.js';
import { SlaPolicy } from './sla.policy.js';
import { SlaService } from './sla.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: SLA_QUEUE }), CustomersModule],
  controllers: [SlaController],
  providers: [SlaService, SlaDefinitionsService, SlaPolicy, SlaProcessor, SlaScheduler],
  exports: [SlaService],
})
export class SlaModule {}
