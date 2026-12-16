import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { userSettings } from '../database/schema.js';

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
    await this.db
      .insert(userSettings)
      .values({ userId, key, value })
      .onConflictDoUpdate({ target: [userSettings.userId, userSettings.key], set: { value, updatedAt: new Date() } });
  }

  async remove(userId: string, key: string) {
    await this.db.delete(userSettings).where(and(eq(userSettings.userId, userId), eq(userSettings.key, key)));
  }
}
