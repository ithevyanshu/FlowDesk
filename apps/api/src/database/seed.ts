// Makes the first workspace (the POA defaults in docs/requirements.md) and its admin.
// Idempotent: when the admin already exists, nothing changes.
import { pathToFileURL } from 'node:url';
import { PasswordHasher } from '@nestjs/authentication';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { provisionOrganisation } from '../tenancy/provision.js';
import { normalizeEmail } from '../users/normalize-email.js';
import * as schema from './schema.js';
import { users } from './schema.js';

export async function seed(databaseUrl: string) {
  const db = drizzle({ connection: databaseUrl, schema });
  try {
    await seedWith(db);
  } finally {
    await db.$client.end();
  }
}

async function seedWith(db: ReturnType<typeof drizzle<typeof schema>>) {
  const adminEmail = normalizeEmail(process.env.SEED_ADMIN_EMAIL ?? 'admin@itsm.local');
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (await db.query.users.findFirst({ where: eq(users.email, adminEmail) })) {
    console.log(`Seed complete. Admin ${adminEmail} already existed.`);
    return;
  }
  // The password is only for the first start: once there are people, it can be taken out of the settings.
  if (!adminPassword && (await db.query.users.findFirst({ columns: { id: true } }))) {
    console.log('Seed complete. There are people already, and no SEED_ADMIN_PASSWORD to add another admin with.');
    return;
  }
  if (!adminPassword || adminPassword.length < 12) {
    throw new Error('Set SEED_ADMIN_PASSWORD (12+ characters) in .env');
  }
  await provisionOrganisation(db, {
    name: process.env.SEED_ORG_NAME ?? 'My organisation',
    kind: 'company',
    timeZone: 'Asia/Kolkata',
    calendarName: 'India business hours',
    admin: {
      email: adminEmail,
      name: 'FlowDesk Administrator',
      passwordHash: await new PasswordHasher().hash(adminPassword),
      // The seed password sits in .env: the admin chooses their own at first sign-in.
      passwordChangeRequired: true,
    },
  });
  console.log(`Seed complete. Admin ${adminEmail} created.`);
}

// Run as a script: pnpm db:seed
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed(process.env.DATABASE_URL!).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
