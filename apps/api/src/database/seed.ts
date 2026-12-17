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
  kbArticles,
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
        name: `${sla.priority} tickets`,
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
      // The seed password sits in .env: the admin chooses their own at first sign-in.
      passwordChangeRequired: true,
    })
    .onConflictDoNothing()
    .returning({ id: users.id });

  // Starter knowledge base articles, so the portal's search has answers on day one. Edit or archive them freely.
  const admin = (await db.query.users.findFirst({ where: eq(users.email, adminEmail) }))!;
  for (const article of STARTER_ARTICLES) {
    await db
      .insert(kbArticles)
      .values({
        title: article.title,
        slug: article.slug,
        body: article.body,
        categoryId: await categoryId(article.category),
        status: 'published',
        authorId: admin.id,
        publishedAt: new Date(),
      })
      .onConflictDoNothing();
  }

  console.log(`Seed complete. Admin ${adminEmail} ${created.length ? 'created' : 'already existed'}.`);
}

const STARTER_ARTICLES = [
  {
    slug: 'raise-a-ticket-that-gets-solved-quickly',
    title: 'Raise a ticket that gets solved quickly',
    category: 'Other',
    body: `A good ticket saves a round of questions. When you report a problem:

- **Say what you were doing** and what happened instead.
- **Copy the exact error message**, or attach a screenshot.
- **Say who is affected**: just you, your team, or everyone. This sets the priority.
- **Say when it started**, and whether anything changed just before.

## Request something instead

If you need something new, such as a laptop or access to an application, use **Request something** on the new ticket page. Some requests need approval first; you'll get an email when they're decided.

## After you raise it

You'll get an email when someone replies, and when the ticket is resolved. If the fix didn't work, reopen the ticket from its page within 3 days.`,
  },
  {
    slug: 'wi-fi-or-vpn-will-not-connect',
    title: "Wi-Fi or VPN won't connect",
    category: 'Network',
    body: `Most connection problems clear with these steps, in order:

1. Turn Wi-Fi off and on again, or restart your computer.
2. Check whether others nearby have the same problem. If they do, report it as a problem affecting several people.
3. Forget the Wi-Fi network and join it again with your usual sign-in.
4. For the VPN, sign out of the VPN client, quit it, and start it again.
5. Check the date and time on your computer: a wrong clock stops secure connections.

## Still not working?

Raise a ticket in the **Network** category. Include the network or VPN name, the error message, and where you are (office, floor, or home).`,
  },
  {
    slug: 'printer-shows-offline',
    title: 'Printer shows offline or prints nothing',
    category: 'Hardware',
    body: `Before raising a ticket:

1. Check the printer's screen for paper jams, empty trays or low toner.
2. Turn the printer off, wait 30 seconds, and turn it on again.
3. On your computer, open the print queue and cancel stuck jobs, then print again.
4. Make sure you picked the right printer: the name is on a label on the printer.

## Still offline?

Raise a ticket in the **Hardware** category with the printer's name and location, and a photo of any message on its screen.`,
  },
  {
    slug: 'email-or-calendar-not-syncing',
    title: 'Email or calendar not syncing',
    category: 'Email & Collaboration',
    body: `If new mail or meetings don't appear:

1. Check that you're online: open a website to be sure.
2. Close the mail app completely and open it again.
3. Check your mailbox in a web browser. If the mail is there, the problem is the app on your device.
4. On a phone, remove the account and add it again.

## Still not syncing?

Raise a ticket in the **Email & Collaboration** category. Say which app and device you use, and whether the web version works.`,
  },
];

// Run as a script: pnpm db:seed
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed(process.env.DATABASE_URL!).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
