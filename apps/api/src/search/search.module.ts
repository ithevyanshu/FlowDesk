import { Module } from '@nestjs/common';
import { KbModule } from '../kb/kb.module.js';
import { SubtasksModule } from '../subtasks/subtasks.module.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { SearchController } from './search.controller.js';
import { SearchService } from './search.service.js';

@Module({
  imports: [TicketsModule, SubtasksModule, KbModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class SearchModule {}
