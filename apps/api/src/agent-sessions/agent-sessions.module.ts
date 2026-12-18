import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AgentSessionsController } from './agent-sessions.controller.js';
import { AGENT_SESSIONS_QUEUE, AgentSessionsProcessor, AgentSessionsScheduler } from './agent-sessions.jobs.js';
import { AgentSessionsService } from './agent-sessions.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: AGENT_SESSIONS_QUEUE })],
  controllers: [AgentSessionsController],
  providers: [AgentSessionsService, AgentSessionsProcessor, AgentSessionsScheduler],
  exports: [AgentSessionsService],
})
export class AgentSessionsModule {}
