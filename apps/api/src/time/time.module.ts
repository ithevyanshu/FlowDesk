import { Module } from '@nestjs/common';
import { CustomersModule } from '../crm/customers.module.js';
import { SubtasksModule } from '../subtasks/subtasks.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { TimeController } from './time.controller.js';
import { TimeService } from './time.service.js';

@Module({
  imports: [CustomersModule, TicketsModule, SubtasksModule],
  controllers: [TimeController],
  providers: [TimeService],
  exports: [TimeService],
})
export class TimeModule {}
