import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { ActivitiesService } from './activities.service.js';

export const ACTIVITIES_QUEUE = 'activities';
const REMIND_EVERY = 15 * 60_000;

/** Emails people the follow-ups that are due. BullMQ hands each run to one worker. */
@Processor(ACTIVITIES_QUEUE)
export class ActivityReminders extends WorkerHost {
  private readonly logger = new Logger(ActivityReminders.name);

  constructor(private readonly activities: ActivitiesService) {
    super();
  }

  async process(job: Job) {
    if (job.name !== 'remind') return;
    const result = await this.activities.remind();
    if (result.people) this.logger.log(`Follow-up reminders: ${JSON.stringify(result)}`);
    return result;
  }
}

/** Keeps one run scheduled every 15 minutes. FOLLOW_UP_REMINDERS=off turns it off (the e2e tests run it themselves). */
@Injectable()
export class ActivityReminderScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(ACTIVITIES_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap() {
    if (process.env.FOLLOW_UP_REMINDERS === 'off') return;
    await this.queue.upsertJobScheduler('follow-up-reminders', { every: REMIND_EVERY }, { name: 'remind', opts: { removeOnComplete: 50, removeOnFail: 200 } });
  }
}
