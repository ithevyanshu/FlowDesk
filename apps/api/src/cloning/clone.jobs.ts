import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { CloneRefreshService } from './refresh.service.js';

export const CLONE_BACKUPS_QUEUE = 'clone-backups';
const PRUNE_EVERY = 60 * 60 * 1000;

/** Deletes refresh backups past their 7 days: they hold a whole workspace, passwords included. */
@Processor(CLONE_BACKUPS_QUEUE)
export class CloneBackupsProcessor extends WorkerHost {
  private readonly logger = new Logger(CloneBackupsProcessor.name);

  constructor(private readonly refreshes: CloneRefreshService) {
    super();
  }

  async process(job: Job) {
    if (job.name !== 'prune') return;
    const deleted = await this.refreshes.prune();
    if (deleted) this.logger.log(`Clone refresh: deleted ${deleted} expired backups`);
    return { deleted };
  }
}

/** Keeps one prune scheduled every hour; restarts and extra instances share the schedule. */
@Injectable()
export class CloneBackupsScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(CLONE_BACKUPS_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap() {
    await this.queue.upsertJobScheduler('clone-backups-prune', { every: PRUNE_EVERY }, { name: 'prune', opts: { removeOnComplete: 50, removeOnFail: 200 } });
  }
}
