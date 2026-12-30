import { Module, type ExecutionContext } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule, type ThrottlerOptions } from '@nestjs/throttler';
import type { User } from '../users/user.js';
import { PlanLimitsService } from './plan-limits.service.js';
import type { PlanLimits } from './plans.js';
import { RATE_LIMIT_GROUPS, type LimitGroup } from './rate-limit.decorator.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Req = { user?: User; ip?: string; body?: { email?: unknown; admin?: { email?: unknown } } };
/** The account a sign-in, a sign-up or a forgotten password is about. */
const emailOf = (r: Req) => {
  const email = r.body?.email ?? r.body?.admin?.email;
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
};
const requestOf = (context: ExecutionContext) => context.switchToHttp().getRequest<Req>();
const userOf = (context: ExecutionContext) => requestOf(context).user;
const groupsOf = (context: ExecutionContext): LimitGroup[] => Reflect.getMetadata(RATE_LIMIT_GROUPS, context.getHandler()) ?? [];

/** RATE_LIMITS=off drops the plan limits (tests); the sign-in limits always apply. */
const planLimitsOff = () => process.env.RATE_LIMITS === 'off';

@Module({
  providers: [PlanLimitsService, RedisThrottlerStorage],
  exports: [PlanLimitsService, RedisThrottlerStorage],
})
class PlanLimitsModule {}

/**
 * Rate limits, counted in Redis:
 * - sign-in, sign-up and password changes: SIGNIN_LIMIT a minute per person and address (one
 *   person's typos never lock out a colleague), and SIGNIN_IP_LIMIT a minute per address, so one
 *   machine can't try a password against every account, and SIGNIN_ACCOUNT_LIMIT per 15 minutes
 *   for one account from anywhere;
 * - links in emails that need no sign-in (approvals): LINK_LIMIT a minute per address;
 * - every signed-in request, and AI messages, topic steps and new records, by the workspace's
 *   plan (src/rate-limits/plans.ts).
 * Over a limit the API answers 429 with Retry-After. Import it right after AuthenticationModule:
 * its guard must run after sign-in has set request.user.
 */
@Module({
  imports: [
    PlanLimitsModule,
    ThrottlerModule.forRootAsync({
      imports: [PlanLimitsModule],
      inject: [PlanLimitsService, RedisThrottlerStorage],
      useFactory: (plans: PlanLimitsService, storage: RedisThrottlerStorage) => {
        const planLimit = (key: keyof PlanLimits) => async (context: ExecutionContext) => (await plans.forOrg(userOf(context)!.orgId)).limits[key];
        const byPlan = (name: string, key: keyof PlanLimits, ttl: number, group: LimitGroup | null, per: 'person' | 'workspace' = 'person'): ThrottlerOptions => ({
          name,
          ttl,
          limit: planLimit(key),
          skipIf: (context) => planLimitsOff() || !userOf(context) || (group !== null && !groupsOf(context).includes(group)),
          getTracker: (req) => (per === 'workspace' ? `org:${(req as Req).user!.orgId}` : `user:${(req as Req).user!.id}`),
        });
        const signin = (context: ExecutionContext) => !groupsOf(context).includes('signin');
        return {
          storage,
          errorMessage: 'Too many requests. Wait a moment and try again.',
          // One count per limit and person (or address), whatever the route.
          generateKey: (_context, tracker, name) => `${name}:${tracker}`,
          throttlers: [
            {
              name: 'signin',
              ttl: MINUTE,
              limit: () => Number(process.env.SIGNIN_LIMIT ?? 10),
              skipIf: signin,
              getTracker: (req) => {
                const r = req as Req;
                return r.user ? `user:${r.user.id}` : `${r.ip}|${emailOf(r)}`;
              },
            },
            {
              name: 'signin-ip',
              ttl: MINUTE,
              limit: () => Number(process.env.SIGNIN_IP_LIMIT ?? 60),
              skipIf: signin,
              getTracker: (req) => `ip:${(req as Req).ip}`,
            },
            {
              // From any number of addresses: slow guessing at one account, or a flood of emails to it.
              name: 'signin-account',
              ttl: 15 * MINUTE,
              limit: () => Number(process.env.SIGNIN_ACCOUNT_LIMIT ?? 30),
              skipIf: (context) => signin(context) || !!userOf(context) || !emailOf(requestOf(context)),
              getTracker: (req) => `account:${emailOf(req as Req)}`,
            },
            {
              name: 'links',
              ttl: MINUTE,
              limit: () => Number(process.env.LINK_LIMIT ?? 30),
              skipIf: (context) => !groupsOf(context).includes('links'),
              getTracker: (req) => `ip:${(req as Req).ip}`,
            },
            byPlan('api', 'apiPerMinute', MINUTE, null),
            byPlan('ai', 'aiMessagesPerHour', HOUR, 'ai'),
            byPlan('ai-workspace', 'aiMessagesPerDay', DAY, 'ai', 'workspace'),
            byPlan('topics', 'topicRunsPerMinute', MINUTE, 'topics'),
            byPlan('records', 'recordsPerHour', HOUR, 'records'),
          ],
        };
      },
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
  exports: [PlanLimitsModule],
})
export class RateLimitsModule {}
