import { Module } from '@nestjs/common';
import { KbModule } from '../kb/kb.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { TopicsController } from './topics.controller.js';
import { TopicsService } from './topics.service.js';

@Module({
  imports: [TicketsModule, KbModule],
  controllers: [TopicsController],
  providers: [TopicsService],
  exports: [TopicsService],
})
export class TopicsModule {}
