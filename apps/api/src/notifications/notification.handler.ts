import { Injectable } from '@nestjs/common';
import { OnOutboxMessage, type OutboxHandlerContext } from '@nestjs/outbox';
import { EmailJobs } from './email.jobs.js';
import { NOTIFICATION_TOPIC, type NotificationEvent } from './notification-events.js';
import { Recipients } from './recipients.js';

/** After the change commits: one email job per recipient. */
@Injectable()
export class NotificationHandler {
  constructor(
    private readonly recipients: Recipients,
    private readonly emailJobs: EmailJobs,
  ) {}

  // If Redis is down, the outbox retries with backoff; a repeat adds jobs whose ids exist already.
  @OnOutboxMessage(NOTIFICATION_TOPIC, { consumer: 'notification-emails' })
  async queueEmails(event: NotificationEvent, { message }: OutboxHandlerContext) {
    const userIds = await this.recipients.for(event);
    await this.emailJobs.add(userIds.map((userId) => ({ key: `${message.id}-${userId}`, userId, event })));
  }
}
