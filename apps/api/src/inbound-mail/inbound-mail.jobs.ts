import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { InboundMailService } from './inbound-mail.service.js';

export const INBOUND_MAIL_QUEUE = 'inbound-mail';

/** INBOUND_MAIL=off: no mailbox is read, whatever the workspaces have set. */
const pollSeconds = () => Math.max(15, Number(process.env.INBOUND_POLL_SECONDS ?? 60) || 60);

/** Reads every workspace's mailbox. One worker takes each job; a lock per mailbox covers "Check now". */
@Processor(INBOUND_MAIL_QUEUE)
export class InboundMailProcessor extends WorkerHost {
  constructor(private readonly inbound: InboundMailService) {
    super();
  }

  async process(job: Job) {
    if (job.name === 'poll') return this.inbound.pollAll();
  }
}

/** Keeps one poll scheduled; restarts and extra instances share the schedule. */
@Injectable()
export class InboundMailScheduler implements OnApplicationBootstrap {
  constructor(@InjectQueue(INBOUND_MAIL_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap() {
    if (process.env.INBOUND_MAIL === 'off') {
      await this.queue.removeJobScheduler('inbound-mail-poll');
      return;
    }
    await this.queue.upsertJobScheduler('inbound-mail-poll', { every: pollSeconds() * 1000 }, { name: 'poll', opts: { removeOnComplete: 20, removeOnFail: 100 } });
  }
}
