import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { AgentSessionsService } from './agent-sessions.service.js';

export const AGENT_SESSIONS_QUEUE = 'agent-sessions';
const PRUNE_EVERY = 60 * 60 * 1000;

/** Ends idle sessions and deletes the ones past 90 days. BullMQ runs each on one worker. */
@Processor(AGENT_SESSIONS_QUEUE)
export class AgentSessionsProcessor extends WorkerHost {
  private readonly logger = new Logger(AgentSessionsProcessor.name);

  constructor(private readonly sessions: AgentSessionsService) {
    super();
  }

  async process(job: Job) {
    if (job.name !== 'prune') return;
    const result = await this.sessions.prune();
    if (result.deleted) this.logger.log(`Agent sessions: deleted ${result.deleted} past ${90} days`);
    return result;
  }
}

/** Keeps one prune scheduled every hour; restarts and extra instances share the schedule. */
@Injectable()
export class AgentSessionsScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(AGENT_SESSIONS_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap() {
    await this.queue.upsertJobScheduler('agent-sessions-prune', { every: PRUNE_EVERY }, { name: 'prune', opts: { removeOnComplete: 50, removeOnFail: 200 } });
  }
}
