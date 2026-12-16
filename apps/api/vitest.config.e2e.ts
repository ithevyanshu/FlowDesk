import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// E2E tests run against the migrated, seeded database from docker-compose.yml.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
