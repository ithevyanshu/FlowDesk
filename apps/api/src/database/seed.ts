// Seeds the reference data agreed in docs/requirements.md (POA defaults) and a first admin.
// Idempotent: run `pnpm db:seed` again after editing to add missing rows; existing rows are kept.
import { pathToFileURL } from 'node:url';
import { PasswordHasher } from '@nestjs/authentication';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { normalizeEmail } from '../users/normalize-email.js';
import * as schema from './schema.js';
import {
  businessCalendars,
  catalogItems,
  categories,
  groups,
  slaPolicies,
  users,
  type CatalogField,
  type Priority,
} from './schema.js';

const HOUR = 60;
const BUSINESS_DAY = 9 * HOUR; // Mon-Fri 09:00-18:00

export async function seed(databaseUrl: string) {
  const db = drizzle({ connection: databaseUrl, schema });
  try {
    await seedWith(db);
  } finally {
    await db.$client.end();
  }
}

async function seedWith(db: ReturnType<typeof drizzle<typeof schema>>) {
  const [calendar] = await db
    .insert(businessCalendars)
    .values({
      name: 'India business hours',
      timeZone: 'Asia/Kolkata',
      workingHours: [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '18:00' })),
    })
    .onConflictDoNothing()
    .returning();
  const calendarId =
    calendar?.id ??
    (await db.query.businessCalendars.findFirst({ where: eq(businessCalendars.name, 'India business hours') }))!.id;

  // P1/P2 run 24x7 (calendarId null); P3/P4 on business hours.
  const slas: { priority: Priority; response: number; resolution: number; business: boolean }[] = [
    { priority: 'P1', response: 15, resolution: 4 * HOUR, business: false },
    { priority: 'P2', response: 30, resolution: 8 * HOUR, business: false },
    { priority: 'P3', response: 4 * HOUR, resolution: 3 * BUSINESS_DAY, business: true },
    { priority: 'P4', response: BUSINESS_DAY, resolution: 5 * BUSINESS_DAY, business: true },
  ];
  for (const sla of slas) {
    const existing = await db.query.slaPolicies.findFirst({ where: eq(slaPolicies.priority, sla.priority) });
    if (!existing) {
      await db.insert(slaPolicies).values({
        priority: sla.priority,
        responseMinutes: sla.response,
        resolutionMinutes: sla.resolution,
        calendarId: sla.business ? calendarId : null,
      });
    }
  }

  const groupNames = ['Service Desk', 'Desktop Support', 'Application Support', 'Network Team'];
  await db
    .insert(groups)
    .values(groupNames.map((name) => ({ name })))
    .onConflictDoNothing();
  const groupId = async (name: string) => (await db.query.groups.findFirst({ where: eq(groups.name, name) }))!.id;

  const categoryGroups: [string, string][] = [
    ['Hardware', 'Desktop Support'],
    ['Software', 'Application Support'],
    ['Network', 'Network Team'],
    ['Access & Accounts', 'Service Desk'],
    ['Email & Collaboration', 'Application Support'],
    ['Other', 'Service Desk'],
  ];
  for (const [index, [name, group]] of categoryGroups.entries()) {
    await db
      .insert(categories)
      .values({ name, defaultGroupId: await groupId(group), sortOrder: index })
      .onConflictDoNothing();
  }
  const categoryId = async (name: string) =>
    (await db.query.categories.findFirst({ where: eq(categories.name, name) }))!.id;

  // Starter catalog: replace with the items stakeholders agree (requirements open question 3).
  const justification: CatalogField = { key: 'justification', label: 'Business justification', type: 'textarea', required: true };
  const catalog = [
    {
      name: 'New laptop',
      description: 'Request a laptop for a new joiner or a replacement.',
      category: 'Hardware',
      group: 'Desktop Support',
      requiresApproval: true,
      formFields: [
        { key: 'model', label: 'Model', type: 'select', required: true, options: ['Standard', 'Developer'] },
        justification,
      ] satisfies CatalogField[],
    },
    {
      name: 'Software installation',
      description: 'Install licensed software on your device.',
      category: 'Software',
      group: 'Application Support',
      requiresApproval: true,
      formFields: [{ key: 'software', label: 'Software name', type: 'text', required: true }, justification] satisfies CatalogField[],
    },
    {
      name: 'Access to a shared folder or system',
      description: 'Get access to an application, folder or mailbox.',
      category: 'Access & Accounts',
      group: 'Service Desk',
      requiresApproval: true,
      formFields: [{ key: 'system', label: 'System or folder', type: 'text', required: true }, justification] satisfies CatalogField[],
    },
    {
      name: 'Password reset',
      description: 'Reset a password for an internal system.',
      category: 'Access & Accounts',
      group: 'Service Desk',
      requiresApproval: false,
      formFields: [{ key: 'system', label: 'System', type: 'text', required: true }] satisfies CatalogField[],
    },
  ];
  for (const item of catalog) {
    await db
      .insert(catalogItems)
      .values({
        name: item.name,
        description: item.description,
        categoryId: await categoryId(item.category),
        fulfilmentGroupId: await groupId(item.group),
        requiresApproval: item.requiresApproval,
        formFields: item.formFields,
      })
      .onConflictDoNothing();
  }

  const adminEmail = normalizeEmail(process.env.SEED_ADMIN_EMAIL ?? 'admin@itsm.local');
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!adminPassword || adminPassword.length < 12) {
    throw new Error('Set SEED_ADMIN_PASSWORD (12+ characters) in .env');
  }
  const created = await db
    .insert(users)
    .values({
      email: adminEmail,
      name: 'FlowDesk Administrator',
      roles: ['admin', 'manager', 'agent'],
      emailVerified: true,
      passwordHash: await new PasswordHasher().hash(adminPassword),
    })
    .onConflictDoNothing()
    .returning({ id: users.id });

  console.log(`Seed complete. Admin ${adminEmail} ${created.length ? 'created' : 'already existed'}.`);
}

// Run as a script: pnpm db:seed
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed(process.env.DATABASE_URL!).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
