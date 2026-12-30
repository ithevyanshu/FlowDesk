import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { NotificationRulesModule } from '../notification-rules/notification-rules.module.js';
import { WebhookClient } from './webhook.client.js';
import { WebhookSender } from './webhook-sender.service.js';
import { WebhooksController, WebhooksPolicy } from './webhooks.controller.js';
import { WebhooksService } from './webhooks.service.js';

const WEBHOOKS_QUEUE = 'webhooks';

@Processor(WEBHOOKS_QUEUE)
class WebhookJobs extends WorkerHost {
  constructor(private readonly sender: WebhookSender) {
    super();
  }

  async process(job: Job) {
    if (job.name === 'send') return this.sender.run();
  }
}

/** A round every 10 seconds, by one worker. WEBHOOKS=off turns it off (the e2e tests run it themselves). */
@Injectable()
class WebhookJobScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(WEBHOOKS_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap() {
    if (process.env.WEBHOOKS === 'off') return;
    await this.queue.upsertJobScheduler('webhooks-send', { every: 10_000 }, { name: 'send', opts: { removeOnComplete: 20, removeOnFail: 200 } });
  }
}

/** Other systems told when records change. */
@Module({
  imports: [BullModule.registerQueue({ name: WEBHOOKS_QUEUE }), NotificationRulesModule],
  controllers: [WebhooksController],
  providers: [WebhooksService, WebhookSender, WebhookClient, WebhooksPolicy, WebhookJobs, WebhookJobScheduler],
})
export class WebhooksModule {}
