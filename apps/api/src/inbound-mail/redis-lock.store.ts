import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { LocksStorage, type LockAcquireResult, type LockStore } from '@nestjs/locks';
import { Redis } from 'ioredis';
import { queueOptions } from '../queue.config.js';

/** Takes a free lock, expiring on Redis's clock, with a token from a counter that only grows. */
const ACQUIRE = `
if redis.call('SET', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2]) then
  return redis.call('INCR', KEYS[2])
end
return 0
`;
const RENEW = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`;
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

/** @nestjs/locks' locks in the Redis every instance shares with the queues. */
@Injectable()
export class RedisLockStore implements LockStore, OnModuleDestroy {
  private readonly redis: Redis;
  private readonly prefix: string;

  constructor(storage: LocksStorage) {
    const { connection, prefix } = queueOptions();
    this.redis = new Redis({ ...(connection as object), lazyConnect: true, maxRetriesPerRequest: 1 });
    this.redis.on('error', () => undefined); // each call reports its own failure
    this.prefix = `${prefix}:locks`;
    storage.registerSource(this);
  }

  async acquire(key: string, owner: string, ttl: number): Promise<LockAcquireResult> {
    const token = Number(await this.redis.eval(ACQUIRE, 2, `${this.prefix}:key:${key}`, `${this.prefix}:fencing-token`, owner, ttl));
    return token > 0 ? { acquired: true, fencingToken: token } : { acquired: false };
  }

  async renew(key: string, owner: string, ttl: number) {
    return (await this.redis.eval(RENEW, 1, `${this.prefix}:key:${key}`, owner, ttl)) === 1;
  }

  async release(key: string, owner: string) {
    return (await this.redis.eval(RELEASE, 1, `${this.prefix}:key:${key}`, owner)) === 1;
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
