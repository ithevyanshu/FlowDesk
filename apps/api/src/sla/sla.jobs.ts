import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { SlaService } from './sla.service.js';

export const SLA_QUEUE = 'sla';
const SWEEP_EVERY = 60_000;

/** Runs the SLA sweep. BullMQ hands each run to one worker, however many API instances there are. */
@Processor(SLA_QUEUE)
export class SlaProcessor extends WorkerHost {
  private readonly logger = new Logger(SlaProcessor.name);

  constructor(private readonly slaService: SlaService) {
    super();
  }

  async process(job: Job) {
    if (job.name !== 'sweep') return;
    const result = await this.slaService.sweep();
    if (result.warned || result.breached || result.closed) this.logger.log(`SLA sweep: ${JSON.stringify(result)}`);
    return result;
  }
}

/** Keeps one sweep scheduled every minute. SLA_SWEEP=off turns it off (the e2e tests run sweeps themselves). */
@Injectable()
export class SlaScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(SLA_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap() {
    if (process.env.SLA_SWEEP === 'off') return;
    // Upsert: restarts and extra instances share the one schedule.
    await this.queue.upsertJobScheduler(
      'sla-sweep',
      { every: SWEEP_EVERY },
      { name: 'sweep', opts: { removeOnComplete: 100, removeOnFail: 500 } },
    );
  }
}
