import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ThrottlerStorageService, type ThrottlerStorage } from '@nestjs/throttler';
import { Redis } from 'ioredis';
import { queueOptions } from '../queue.config.js';

/**
 * Counts in one fixed window per key: the first hit starts the window, and going over the limit
 * blocks the key for `blockDuration`. Returns [hits, ms left in the window, ms left blocked].
 */
const INCREMENT = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local left = redis.call('PTTL', KEYS[1])
local blocked = redis.call('PTTL', KEYS[2])
if blocked <= 0 and hits > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  blocked = tonumber(ARGV[3])
end
return { hits, left, blocked }
`;

/**
 * Rate-limit counts in Redis, so every API process shares them and a restart keeps them.
 * If Redis can't be reached, counting falls back to this process's memory rather than letting
 * everything through or turning everyone away.
 */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly fallback = new ThrottlerStorageService();
  private readonly redis: Redis;
  private readonly prefix: string;
  private warned = 0;

  constructor() {
    const { connection, prefix } = queueOptions();
    this.redis = new Redis({ ...(connection as object), lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
    this.redis.on('error', () => undefined); // reported once a minute by increment()
    this.prefix = process.env.RATE_LIMIT_PREFIX ?? `${prefix}:rl`;
  }

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string): ReturnType<ThrottlerStorage['increment']> {
    try {
      if (this.redis.status === 'wait') await this.redis.connect();
      const [hits, left, blocked] = (await this.redis.eval(INCREMENT, 2, `${this.prefix}:${key}`, `${this.prefix}:${key}:blocked`, ttl, limit, blockDuration)) as number[];
      return {
        totalHits: hits!,
        timeToExpire: Math.max(1, Math.ceil(left! / 1000)),
        isBlocked: blocked! > 0,
        timeToBlockExpire: Math.max(0, Math.ceil(blocked! / 1000)),
      };
    } catch (e) {
      if (Date.now() - this.warned > 60_000) {
        this.warned = Date.now();
        this.logger.warn(`Rate limits are counted in memory: Redis is unreachable (${e instanceof Error ? e.message : String(e)})`);
      }
      return this.fallback.increment(key, ttl, limit, blockDuration, throttlerName);
    }
  }

  async onModuleDestroy() {
    this.fallback.onApplicationShutdown?.();
    if (this.redis.status !== 'wait' && this.redis.status !== 'end') await this.redis.quit().catch(() => undefined);
  }
}
