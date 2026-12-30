import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Redis } from 'ioredis';
import pg from 'pg';
import { seed } from '../src/database/seed.js';

/**
 * The tests' BullMQ prefix, so their jobs never mix with the dev server's. Two runs at once each
 * need their own, along with their own TEST_DATABASE_URL.
 */
export const E2E_QUEUE_PREFIX = process.env.E2E_QUEUE_PREFIX ?? 'flowdesk-test';

/**
 * Creates the e2e database if needed, then migrates and seeds it, and empties the tests' queues.
 * Runs once per `pnpm test:e2e`.
 */
export default async function setup() {
  const url = new URL(process.env.DATABASE_URL!);
  const name = url.pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`Refusing to run e2e tests against non-test database "${name}"`);

  const admin = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString() });
  await admin.connect();
  const { rowCount } = await admin.query('select 1 from pg_database where datname = $1', [name]);
  if (!rowCount) await admin.query(`create database "${name.replace(/"/g, '""')}"`);
  await admin.end();

  const db = drizzle({ connection: url.toString() });
  // Notifications an earlier run never handed on would hold up this run's deliverEmails().
  await db.execute(sql`do $$ declare t text; begin
    for t in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'nest_outbox' and tablename not like '%migration%'
    loop execute 'truncate ' || t || ' cascade'; end loop; end $$`);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
  await db.$client.end();
  await seed(url.toString());
  // As if the seeded admin had chosen their own password: until then an account opens nothing.
  const seeded = new pg.Client({ connectionString: url.toString() });
  await seeded.connect();
  await seeded.query('update users set password_change_required = false');
  await seeded.end();
  await clearTestQueues();
}

/**
 * A run that was stopped part-way leaves jobs in the tests' queues, and the next run would wait
 * on them (an email queue that never drains). Only keys under the test prefix are removed.
 */
async function clearTestQueues() {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { lazyConnect: true, maxRetriesPerRequest: 1 });
  await redis.connect();
  try {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${E2E_QUEUE_PREFIX}:*`, 'COUNT', 1000);
      if (keys.length) await redis.unlink(...keys);
      cursor = next;
    } while (cursor !== '0');
  } finally {
    redis.disconnect();
  }
}
