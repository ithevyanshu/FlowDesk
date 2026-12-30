#!/bin/sh
# Brings the database up to date, then starts the API. Safe to run on every start:
# each step only applies what is missing.
set -e
echo "Applying database migrations"
node dist/database/migrate.js
echo "Applying outbox migrations"
node_modules/.bin/nest-outbox migrate
echo "Seeding reference data (existing rows are kept)"
node dist/database/seed.js
# Only the seed needs it: the running app doesn't hold it.
unset SEED_ADMIN_PASSWORD
exec node dist/main
