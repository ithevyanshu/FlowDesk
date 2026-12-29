// What a new workspace starts with: business hours, SLA targets, groups, categories, a starter
// catalog, help articles, the default access rules and its first admin. Used by the seed (the
// first workspace) and by sign-up (every other one). Everything here can be changed afterwards.
import { STARTER_CLASSES } from '../assets/starter-classes.js';
import { defaultRules } from '../access/access-defaults.js';
import { DEFAULT_STAGES } from '../crm/deal-defaults.js';
import type { Db } from '../database/db.js';
import {
  businessCalendars,
  catalogItems,
  categories,
  groups,
  kbArticles,
  organisations,
  aclRules,
  assetClasses,
  dealStages,
  slaPolicies,
  users,
  type CatalogField,
  type OrgKind,
  type Priority,
} from '../database/schema.js';
import { normalizeEmail } from '../users/normalize-email.js';

const HOUR = 60;
const BUSINESS_DAY = 9 * HOUR; // Mon-Fri 09:00-18:00

export interface NewOrganisation {
  name: string;
  kind: OrgKind;
  /** IANA, e.g. 'Asia/Kolkata': the working hours P3 and P4 targets count in. */
  timeZone: string;
  calendarName?: string;
  admin: { email: string; name: string; passwordHash: string; passwordChangeRequired: boolean };
}

/** Makes a workspace and everything it starts with, in one transaction. Returns its id and its admin's. */
export async function provisionOrganisation(db: Db, input: NewOrganisation) {
  return db.transaction(async (tx) => {
    const [org] = await tx.insert(organisations).values({ name: input.name.trim(), kind: input.kind }).returning();
    const orgId = org.id;

    const [admin] = await tx
      .insert(users)
      .values({
        orgId,
        email: normalizeEmail(input.admin.email),
        name: input.admin.name.trim(),
        roles: ['admin', 'manager', 'agent'],
        emailVerified: true,
        passwordHash: input.admin.passwordHash,
        passwordChangeRequired: input.admin.passwordChangeRequired,
      })
      .returning({ id: users.id });

    const [calendar] = await tx
      .insert(businessCalendars)
      .values({
        orgId,
        name: input.calendarName ?? 'Business hours',
        timeZone: input.timeZone,
        workingHours: [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '18:00' })),
      })
      .returning();

    // P1 and P2 run around the clock; P3 and P4 in working hours.
    const slas: { priority: Priority; response: number; resolution: number; business: boolean }[] = [
      { priority: 'P1', response: 15, resolution: 4 * HOUR, business: false },
      { priority: 'P2', response: 30, resolution: 8 * HOUR, business: false },
      { priority: 'P3', response: 4 * HOUR, resolution: 3 * BUSINESS_DAY, business: true },
      { priority: 'P4', response: BUSINESS_DAY, resolution: 5 * BUSINESS_DAY, business: true },
    ];
    await tx.insert(slaPolicies).values(
      slas.map((sla) => ({
        orgId,
        name: `${sla.priority} tickets`,
        priority: sla.priority,
        responseMinutes: sla.response,
        resolutionMinutes: sla.resolution,
        calendarId: sla.business ? calendar.id : null,
      })),
    );

    // One person running their own desk starts with one queue; a company with the usual teams.
    const team = input.kind === 'individual';
    const groupNames = team ? ['Service Desk'] : ['Service Desk', 'Desktop Support', 'Application Support', 'Network Team'];
    const groupRows = await tx
      .insert(groups)
      .values(groupNames.map((name) => ({ orgId, name })))
      .returning();
    const groupId = (name: string) => (groupRows.find((g) => g.name === name) ?? groupRows[0]).id;

    const categoryGroups: [string, string][] = [
      ['Hardware', 'Desktop Support'],
      ['Software', 'Application Support'],
      ['Network', 'Network Team'],
      ['Access & Accounts', 'Service Desk'],
      ['Email & Collaboration', 'Application Support'],
      ['Other', 'Service Desk'],
    ];
    const categoryRows = await tx
      .insert(categories)
      .values(categoryGroups.map(([name, group], index) => ({ orgId, name, defaultGroupId: groupId(group), sortOrder: index })))
      .returning();
    const categoryId = (name: string) => categoryRows.find((c) => c.name === name)!.id;

    // A starter catalog: replace it with what the workspace really offers.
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
    await tx.insert(catalogItems).values(
      catalog.map((item) => ({
        orgId,
        name: item.name,
        description: item.description,
        categoryId: categoryId(item.category),
        fulfilmentGroupId: groupId(item.group),
        requiresApproval: item.requiresApproval,
        formFields: item.formFields,
      })),
    );

    // Help articles, so the portal's search has answers on day one.
    await tx.insert(kbArticles).values(
      STARTER_ARTICLES.map((article) => ({
        orgId,
        title: article.title,
        slug: article.slug,
        body: article.body,
        categoryId: categoryId(article.category),
        status: 'published' as const,
        authorId: admin.id,
        publishedAt: new Date(),
      })),
    );

    await tx.insert(assetClasses).values(STARTER_CLASSES.map((c) => ({ orgId, ...c })));
    await tx.insert(dealStages).values(DEFAULT_STAGES.map((s) => ({ orgId, ...s })));
    await tx.insert(aclRules).values(defaultRules(orgId));
    return { orgId, adminId: admin.id };
  });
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
