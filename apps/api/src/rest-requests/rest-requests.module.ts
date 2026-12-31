import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { TicketsModule } from '../tickets/tickets.module.js';
import { UsersModule } from '../users/users.module.js';
import { RestClient } from './rest.client.js';
import { RestRequestsController, RestRequestsPolicy } from './rest-requests.controller.js';
import { RestRequestsService } from './rest-requests.service.js';
import { RestSender } from './rest-sender.service.js';

const REST_QUEUE = 'rest-requests';

@Processor(REST_QUEUE)
class RestJobs extends WorkerHost {
  constructor(private readonly sender: RestSender) {
    super();
  }

  async process(job: Job) {
    if (job.name === 'send') return this.sender.run();
  }
}

/** A round every 10 seconds, by one worker. REST_REQUESTS=off turns it off (the e2e tests run it themselves). */
@Injectable()
class RestJobScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(REST_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap() {
    if (process.env.REST_REQUESTS === 'off') return;
    await this.queue.upsertJobScheduler('rest-requests-send', { every: 10_000 }, { name: 'send', opts: { removeOnComplete: 20, removeOnFail: 200 } });
  }
}

/** Calls to other systems' APIs: set up by admins, sent by hand or by automation rules. */
@Module({
  imports: [BullModule.registerQueue({ name: REST_QUEUE }), TicketsModule, UsersModule],
  controllers: [RestRequestsController],
  providers: [RestRequestsService, RestSender, RestClient, RestRequestsPolicy, RestJobs, RestJobScheduler],
})
export class RestRequestsModule {}
