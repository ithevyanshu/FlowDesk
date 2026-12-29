import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Job, Queue } from 'bullmq';
import { eq } from 'drizzle-orm';
import { dayIn } from '../crm/days.js';
import type { Db } from '../database/db.js';
import { organisations } from '../database/schema.js';
import { withOrg } from '../tenancy/tenant.js';
import { DocumentsService } from './documents/documents.service.js';
import { LeaveService } from './leave/leave.service.js';
import { ChecklistsService } from './people-moves/checklists.service.js';
import { ReviewsService } from './reviews/reviews.service.js';
import { HiringService } from './hiring/hiring.service.js';
import { LeaversService } from './people-moves/leavers.service.js';

export const HR_QUEUE = 'hr';
const EVERY = 60 * 60_000;

/** What HR's records need done as days pass. Each step does nothing the second time, so it runs every hour and misses no day. */
@Injectable()
export class HrDaily {
  private readonly logger = new Logger(HrDaily.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly leave: LeaveService,
    private readonly checklists: ChecklistsService,
    private readonly documents: DocumentsService,
    private readonly leavers: LeaversService,
    private readonly reviews: ReviewsService,
    private readonly hiring: HiringService,
  ) {}

  async run(day = dayIn(new Date())) {
    const orgs = await this.db.select({ id: organisations.id }).from(organisations).where(eq(organisations.hrEnabled, true));
    for (const { id } of orgs) await withOrg(id, () => this.forWorkspace(day));
  }

  /** One step or workspace that fails doesn't hold up the others: it's tried again in an hour. */
  async forWorkspace(day: string) {
    const steps: Record<string, () => Promise<number>> = {
      'people left': () => this.leavers.close(day),
      'leave credited': () => this.leave.credit(day),
      'leave reminders': () => this.leave.remind(day),
      'task reminders': () => this.checklists.remind(day),
      'document reminders': () => this.documents.remind(day),
      'review reminders': () => this.reviews.remind(day),
      'interview reminders': () => this.hiring.remind(day),
      'candidates deleted': () => this.hiring.forget(day),
    };
    for (const [name, step] of Object.entries(steps)) {
      try {
        const n = await step();
        if (n) this.logger.log(`HR: ${name}, ${n}`);
      } catch (e) {
        this.logger.error(`HR: ${name} failed`, e instanceof Error ? e.stack : String(e));
      }
    }
  }
}

@Processor(HR_QUEUE)
export class HrJobs extends WorkerHost {
  constructor(private readonly daily: HrDaily) {
    super();
  }
  async process(job: Job) {
    if (job.name === 'daily') await this.daily.run();
  }
}

/** HR_JOBS=off turns it off (the e2e tests run the steps themselves). */
@Injectable()
export class HrJobScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(HR_QUEUE) private readonly queue: Queue) {}
  async onApplicationBootstrap() {
    if (process.env.HR_JOBS === 'off') return;
    await this.queue.upsertJobScheduler('hr-daily', { every: EVERY }, { name: 'daily', opts: { removeOnComplete: 50, removeOnFail: 200 } });
  }
}
