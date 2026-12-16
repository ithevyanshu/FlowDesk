import type { QueueOptions } from 'bullmq';

/**
 * BullMQ's Redis connection from REDIS_URL. QUEUE_PREFIX keeps environments
 * that share a Redis (the dev server and the e2e tests) out of each other's jobs.
 */
export function queueOptions(): QueueOptions {
  const url = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  return {
    prefix: process.env.QUEUE_PREFIX ?? 'flowdesk',
    connection: {
      host: url.hostname,
      port: Number(url.port || 6379),
      username: url.username || undefined,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : undefined,
      ...(url.protocol === 'rediss:' && { tls: {} }),
    },
  };
}
