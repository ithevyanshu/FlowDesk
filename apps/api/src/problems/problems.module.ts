import { Module } from '@nestjs/common';
import { KbModule } from '../kb/kb.module.js';
import { RoutingModule } from '../routing/routing.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { ProblemPolicy } from './problem.policy.js';
import { ProblemsController } from './problems.controller.js';
import { ProblemsService } from './problems.service.js';

@Module({
  imports: [TicketsModule, RoutingModule, KbModule],
  controllers: [ProblemsController],
  providers: [ProblemsService, ProblemPolicy],
  exports: [ProblemsService],
})
export class ProblemsModule {}
