import { Module } from '@nestjs/common';
import { RoutingModule } from '../routing/routing.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { SubtaskPolicy } from './subtask.policy.js';
import { SubtasksController } from './subtasks.controller.js';
import { SubtasksService } from './subtasks.service.js';

@Module({
  imports: [TicketsModule, RoutingModule],
  controllers: [SubtasksController],
  providers: [SubtasksService, SubtaskPolicy],
  exports: [SubtasksService],
})
export class SubtasksModule {}
