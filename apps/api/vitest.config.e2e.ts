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
    // Every file signs the admin in, so the sign-in limits are raised to fit a full run, and the
    // plan limits are off: test/rate-limits.e2e-spec.ts switches them on for itself.
    env: {
      DATABASE_URL: process.env.DATABASE_URL,
      SLA_SWEEP: 'off',
      FOLLOW_UP_REMINDERS: 'off',
      HR_JOBS: 'off',
      NOTIFICATION_RULES: 'off',
      WEBHOOKS: 'off',
      REST_REQUESTS: 'off',
      REPORT_EMAILS: 'off',
      INBOUND_MAIL: 'off',
      QUEUE_PREFIX: E2E_QUEUE_PREFIX,
      OUTBOX_RELAY: 'off',
      SIGNIN_LIMIT: '40',
      SIGNIN_IP_LIMIT: '1000',
      SIGNIN_ACCOUNT_LIMIT: '1000',
      RATE_LIMITS: 'off',
    },
    // One file at a time: SLA tests sweep with a clock days ahead, which would
    // close or breach other files' tickets if they ran alongside.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
