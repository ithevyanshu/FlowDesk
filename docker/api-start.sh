#!/bin/sh
# Brings the database up to date, then starts the API. Safe to run on every start:
# each step only applies what is missing.
set -e
echo "Applying database migrations"
node_modules/.bin/tsx node_modules/drizzle-kit/bin.cjs migrate
echo "Applying outbox migrations"
node_modules/.bin/nest-outbox migrate
echo "Seeding reference data (existing rows are kept)"
node_modules/.bin/tsx src/database/seed.ts
exec node dist/main
