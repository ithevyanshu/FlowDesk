import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import { E2E_QUEUE_PREFIX } from './test/global-setup.js';

if (existsSync('.env')) process.loadEnvFile('.env');

// E2E tests get their own database (<name>_test), created, migrated and seeded by
// test/global-setup.ts, so they never write into the development database.
const testDatabaseUrl = () => {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `${url.pathname}_test`;
  return url.toString();
};
process.env.DATABASE_URL = testDatabaseUrl();

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./test/global-setup.ts'],
    // Tests run SLA sweeps themselves, and use their own queue keys so the
    // dev server's worker and theirs never pick up each other's jobs.
    // The outbox relay is off too: tests hand notifications on with deliverEmails().
    // Every file signs the admin in, so the sign-in limit is raised to fit a full run.
    env: { DATABASE_URL: process.env.DATABASE_URL, SLA_SWEEP: 'off', QUEUE_PREFIX: E2E_QUEUE_PREFIX, OUTBOX_RELAY: 'off', SIGNIN_LIMIT: '40' },
    // One file at a time: SLA tests sweep with a clock days ahead, which would
    // close or breach other files' tickets if they ran alongside.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
