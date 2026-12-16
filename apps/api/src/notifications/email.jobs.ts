import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { JobsOptions, Queue } from 'bullmq';
import type { NotificationEvent } from './notification-events.js';

export const EMAILS_QUEUE = 'emails';

/** One email: an event, for one recipient. */
export interface EmailJob {
  /** Unique per event and recipient: the job id, the sent_emails row and the idempotency key. */
  key: string;
  userId: string;
  event: NotificationEvent;
}

const jobOptions = {
  // 10 attempts, 2 s apart and doubling: the last about 17 minutes after the first.
  attempts: 10,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 24 * 3600, count: 10_000 },
  removeOnFail: { age: 7 * 24 * 3600 },
} satisfies JobsOptions;

@Injectable()
export class EmailJobs {
  constructor(@InjectQueue(EMAILS_QUEUE) private readonly queue: Queue) {}

  /** A job whose id exists already isn't added again. */
  async add(jobs: EmailJob[]) {
    if (!jobs.length) return;
    await this.queue.addBulk(jobs.map((data) => ({ name: 'ticket', data, opts: { ...jobOptions, jobId: data.key } })));
  }
}
