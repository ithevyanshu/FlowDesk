import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { NOTIFICATION_TOPIC, subjectOf, type NotificationEvent } from './notification-events.js';

/**
 * Records a notification in the caller's transaction, through the outbox: it
 * goes out only if the change commits, and survives a restart until it does.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly outbox: Outbox) {}

  /** `tx` must be the open transaction of the change the event describes. */
  async notify(tx: unknown, ...events: NotificationEvent[]) {
    if (!events.length) return;
    // Keyed by record: one ticket's emails are handed on in the order its changes committed.
    await this.outbox.add(
      tx,
      events.map((payload) => ({ topic: NOTIFICATION_TOPIC, key: subjectOf(payload), payload })),
    );
  }
}
