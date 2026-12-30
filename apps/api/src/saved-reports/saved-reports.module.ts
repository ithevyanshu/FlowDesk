import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { DataTransferModule } from '../data-transfer/data-transfer.module.js';
import { FieldsModule } from '../fields/fields.module.js';
import { ReportRunner } from './report-runner.service.js';
import { SavedReportsController, SavedReportsPolicy } from './saved-reports.controller.js';
import { SavedReportsService } from './saved-reports.service.js';

const REPORTS_QUEUE = 'report-emails';

@Processor(REPORTS_QUEUE)
class ReportJobs extends WorkerHost {
  constructor(private readonly reports: SavedReportsService) {
    super();
  }

  async process(job: Job) {
    if (job.name === 'send-due') return this.reports.sendDue();
  }
}

/** A look each minute for reports that are due. REPORT_EMAILS=off turns it off (the e2e tests run it themselves). */
@Injectable()
class ReportJobScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(REPORTS_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap() {
    if (process.env.REPORT_EMAILS === 'off') return;
    await this.queue.upsertJobScheduler('report-emails-due', { every: 60_000 }, { name: 'send-due', opts: { removeOnComplete: 20, removeOnFail: 200 } });
  }
}

/** Reports people make, and their emails. */
@Module({
  imports: [BullModule.registerQueue({ name: REPORTS_QUEUE }), DataTransferModule, FieldsModule],
  controllers: [SavedReportsController],
  providers: [SavedReportsService, ReportRunner, SavedReportsPolicy, ReportJobs, ReportJobScheduler],
})
export class SavedReportsModule {}
