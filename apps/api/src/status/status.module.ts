import { Module } from '@nestjs/common';
import { TicketsModule } from '../tickets/tickets.module.js';
import { StatusController } from './status.controller.js';
import { StatusPolicy } from './status.policy.js';
import { StatusService } from './status.service.js';

@Module({
  imports: [TicketsModule],
  controllers: [StatusController],
  providers: [StatusService, StatusPolicy],
  exports: [StatusService, StatusPolicy],
})
export class StatusModule {}
