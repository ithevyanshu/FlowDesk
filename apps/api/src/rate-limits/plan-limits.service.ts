import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { organisations } from '../database/schema.js';
import { limitsFor, type Plan, type PlanLimits } from './plans.js';

const CACHE_MS = 60_000;

/** Each workspace's plan and limits, read once a minute at most per process. */
@Injectable()
export class PlanLimitsService {
  private readonly cache = new Map<string, { at: number; value: Promise<{ plan: Plan; limits: PlanLimits }> }>();

  constructor(@InjectDrizzle() private readonly db: Db) {}

  forOrg(orgId: string) {
    const hit = this.cache.get(orgId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = this.db
      .select({ plan: organisations.plan, rateLimits: organisations.rateLimits })
      .from(organisations)
      .where(eq(organisations.id, orgId))
      .then(([row]) => ({ plan: row?.plan ?? 'free', limits: limitsFor(row?.plan ?? 'free', row?.rateLimits) }));
    this.cache.set(orgId, { at: Date.now(), value });
    value.catch(() => this.cache.delete(orgId));
    return value;
  }

  /** After a plan or override changes, so this process uses it at once. */
  forget(orgId: string) {
    this.cache.delete(orgId);
  }
}
