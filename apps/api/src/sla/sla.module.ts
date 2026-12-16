import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { SLA_QUEUE, SlaProcessor, SlaScheduler } from './sla.jobs.js';
import { SlaService } from './sla.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: SLA_QUEUE })],
  providers: [SlaService, SlaProcessor, SlaScheduler],
  exports: [SlaService],
})
export class SlaModule {}
