// Brings the database up to date, without the development tools `pnpm db:migrate` needs: the same
// files in drizzle/, recorded in the same table, so either can carry on from the other.
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const db = drizzle(process.env.DATABASE_URL!);
try {
  await migrate(db, { migrationsFolder: 'drizzle' });
  console.log('Migrations applied');
} finally {
  await db.$client.end();
}
