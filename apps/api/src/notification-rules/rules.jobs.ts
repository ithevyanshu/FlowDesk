import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { RuleRunner } from './rule-runner.service.js';

export const RULES_QUEUE = 'notification-rules';
const EVERY = 60_000;

@Processor(RULES_QUEUE)
export class RuleJobs extends WorkerHost {
  private readonly logger = new Logger(RuleJobs.name);

  constructor(private readonly runner: RuleRunner) {
    super();
  }

  async process(job: Job) {
    if (job.name !== 'check') return;
    const result = await this.runner.run();
    if (result.told || result.changed) this.logger.log(`Notification rules: ${JSON.stringify(result)}`);
    return result;
  }
}

/** One check a minute, by one worker. NOTIFICATION_RULES=off turns it off (the e2e tests run it themselves). */
@Injectable()
export class RuleJobScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(RULES_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap() {
    if (process.env.NOTIFICATION_RULES === 'off') return;
    await this.queue.upsertJobScheduler('notification-rules-check', { every: EVERY }, { name: 'check', opts: { removeOnComplete: 50, removeOnFail: 200 } });
  }
}
