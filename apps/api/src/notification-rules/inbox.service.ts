import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { notifications } from '../database/schema.js';
import { inOrg } from '../tenancy/tenant.js';

/** What's under someone's bell: their own notifications, and no one else's. */
@Injectable()
export class InboxService {
  constructor(@InjectDrizzle() private readonly db: Db) {}

  private mine(userId: string) {
    return and(inOrg(notifications.orgId), eq(notifications.userId, userId), eq(notifications.inApp, true));
  }

  async list(userId: string) {
    const [items, [{ unread }]] = await Promise.all([
      this.db
        .select({ id: notifications.id, title: notifications.title, body: notifications.body, url: notifications.url, readAt: notifications.readAt, createdAt: notifications.createdAt })
        .from(notifications)
        .where(this.mine(userId))
        .orderBy(desc(notifications.createdAt))
        .limit(30),
      this.db
        .select({ unread: count() })
        .from(notifications)
        .where(and(this.mine(userId), isNull(notifications.readAt))),
    ]);
    return { items, unread };
  }

  /** These, or all of them. */
  async read(userId: string, ids?: string[]) {
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(this.mine(userId), isNull(notifications.readAt), ids ? inArray(notifications.id, ids) : undefined));
    return this.list(userId);
  }
}
