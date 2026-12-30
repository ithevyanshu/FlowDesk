import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { userSettings } from '../database/schema.js';
import { MAX_ALL_BYTES, MAX_SETTINGS } from './settings.schemas.js';

@Injectable()
export class SettingsService {
  constructor(@InjectDrizzle() private readonly db: Db) {}

  /** Every setting the user has saved, by name. */
  async all(userId: string): Promise<Record<string, unknown>> {
    const rows = await this.db.select({ key: userSettings.key, value: userSettings.value }).from(userSettings).where(eq(userSettings.userId, userId));
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  async get(userId: string, key: string): Promise<unknown> {
    const [row] = await this.db
      .select({ value: userSettings.value })
      .from(userSettings)
      .where(and(eq(userSettings.userId, userId), eq(userSettings.key, key)));
    return row?.value ?? null;
  }

  async put(userId: string, key: string, value: unknown) {
    await this.db.transaction(async (tx) => {
      // One at a time for a person, so saving many at once can't slip past the limits.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`settings:${userId}`}, 0))`);
      const [others] = await tx
        .select({ n: count(), bytes: sql<number>`coalesce(sum(octet_length(${userSettings.value}::text)), 0)::int` })
        .from(userSettings)
        .where(and(eq(userSettings.userId, userId), ne(userSettings.key, key)));
      if (others.n >= MAX_SETTINGS) throw new BadRequestException(`You can save ${MAX_SETTINGS} settings. Delete a dashboard you don’t use first`);
      if (others.bytes + Buffer.byteLength(JSON.stringify(value)) > MAX_ALL_BYTES) throw new BadRequestException(`Your settings can hold ${MAX_ALL_BYTES / 1_000_000} MB together. Delete a dashboard you don’t use first`);
      await tx
        .insert(userSettings)
        .values({ userId, key, value })
        .onConflictDoUpdate({ target: [userSettings.userId, userSettings.key], set: { value, updatedAt: new Date() } });
    });
  }

  async remove(userId: string, key: string) {
    await this.db.delete(userSettings).where(and(eq(userSettings.userId, userId), eq(userSettings.key, key)));
  }
}
