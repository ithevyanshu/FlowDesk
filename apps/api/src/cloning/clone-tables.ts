// What a clone carries, table by table, in the order rows go back in (what's pointed at first).
import { eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  mfaAuthenticators,
  mfaRecoveryCodes,
} from '../database/auth-schema.js';
import type { Db } from '../database/db.js';
import {
  aclRules,
  aiAgents,
  approvals,
  attachments,
  auditLog,
  businessCalendars,
  catalogItemApprovers,
  catalogItems,
  categories,
  groupMembers,
  groups,
  holidays,
  kbArticles,
  listLayouts,
  organisations,
  sentEmails,
  slaPolicies,
  subtasks,
  tableFields,
  ticketComments,
  ticketSlas,
  tickets,
  ticketLinks,
  topics,
  userIdentities,
  users,
  userSettings,
} from '../database/schema.js';

export interface CloneTable {
  name: string;
  table: PgTable;
  /** This workspace's rows. */
  where: (db: Db, org: string) => SQL;
  /** Sign-in credentials: only a "move" clone, encrypted, carries them. */
  credentials?: boolean;
  /** Columns the database fills in itself, left out on the way back in. */
  generated?: string[];
  /** The person a row belongs to: a refresh leaves the rows of the people it keeps. */
  person?: PgColumn;
}

const ofUsers = (db: Db, org: string) =>
  db.select({ id: users.id }).from(users).where(eq(users.orgId, org));
const ofTickets = (db: Db, org: string) =>
  db.select({ id: tickets.id }).from(tickets).where(eq(tickets.orgId, org));
// The MFA tables keep user ids as text.
const userIdText = (db: Db, org: string) =>
  db
    .select({ id: sql<string>`${users.id}::text` })
    .from(users)
    .where(eq(users.orgId, org));
const inOrg = (col: PgColumn) => (_db: Db, org: string) => eq(col, org);

export const CLONE_TABLES: CloneTable[] = [
  {
    name: 'organisations',
    table: organisations,
    where: (_db, org) => eq(organisations.id, org),
  },
  { name: 'users', table: users, where: inOrg(users.orgId), person: users.id },
  {
    name: 'user_identities',
    table: userIdentities,
    where: (db, org) => inArray(userIdentities.userId, ofUsers(db, org)),
    credentials: true,
    person: userIdentities.userId,
  },
  {
    name: 'mfa_authenticators',
    table: mfaAuthenticators,
    where: (db, org) => inArray(mfaAuthenticators.userId, userIdText(db, org)),
    credentials: true,
    person: mfaAuthenticators.userId,
  },
  {
    name: 'mfa_recovery_codes',
    table: mfaRecoveryCodes,
    where: (db, org) => inArray(mfaRecoveryCodes.userId, userIdText(db, org)),
    credentials: true,
    person: mfaRecoveryCodes.userId,
  },
  {
    name: 'user_settings',
    table: userSettings,
    where: (db, org) => inArray(userSettings.userId, ofUsers(db, org)),
    person: userSettings.userId,
  },
  { name: 'groups', table: groups, where: inOrg(groups.orgId) },
  {
    name: 'group_members',
    table: groupMembers,
    where: (db, org) =>
      inArray(
        groupMembers.groupId,
        db.select({ id: groups.id }).from(groups).where(eq(groups.orgId, org)),
      ),
  },
  {
    name: 'business_calendars',
    table: businessCalendars,
    where: inOrg(businessCalendars.orgId),
  },
  {
    name: 'holidays',
    table: holidays,
    where: (db, org) =>
      inArray(
        holidays.calendarId,
        db
          .select({ id: businessCalendars.id })
          .from(businessCalendars)
          .where(eq(businessCalendars.orgId, org)),
      ),
  },
  { name: 'categories', table: categories, where: inOrg(categories.orgId) },
  { name: 'sla_policies', table: slaPolicies, where: inOrg(slaPolicies.orgId) },
  {
    name: 'catalog_items',
    table: catalogItems,
    where: inOrg(catalogItems.orgId),
  },
  {
    name: 'catalog_item_approvers',
    table: catalogItemApprovers,
    where: (db, org) =>
      inArray(
        catalogItemApprovers.catalogItemId,
        db
          .select({ id: catalogItems.id })
          .from(catalogItems)
          .where(eq(catalogItems.orgId, org)),
      ),
  },
  { name: 'table_fields', table: tableFields, where: inOrg(tableFields.orgId) },
  { name: 'acl_rules', table: aclRules, where: inOrg(aclRules.orgId) },
  { name: 'list_layouts', table: listLayouts, where: inOrg(listLayouts.orgId) },
  { name: 'ai_agents', table: aiAgents, where: inOrg(aiAgents.orgId) },
  { name: 'topics', table: topics, where: inOrg(topics.orgId) },
  { name: 'kb_articles', table: kbArticles, where: inOrg(kbArticles.orgId) },
  { name: 'tickets', table: tickets, where: inOrg(tickets.orgId) },
  {
    name: 'ticket_comments',
    table: ticketComments,
    where: (db, org) => inArray(ticketComments.ticketId, ofTickets(db, org)),
  },
  {
    name: 'attachments',
    table: attachments,
    where: (db, org) => inArray(attachments.ticketId, ofTickets(db, org)),
  },
  {
    name: 'approvals',
    table: approvals,
    where: (db, org) => inArray(approvals.ticketId, ofTickets(db, org)),
  },
  {
    name: 'ticket_links',
    table: ticketLinks,
    where: (db, org) => inArray(ticketLinks.childId, ofTickets(db, org)),
  },
  { name: 'subtasks', table: subtasks, where: inOrg(subtasks.orgId) },
  {
    name: 'ticket_slas',
    table: ticketSlas,
    where: (db, org) => inArray(ticketSlas.ticketId, ofTickets(db, org)),
  },
  // Records of reminders already sent, so the copy doesn't send them again.
  {
    name: 'sent_emails',
    table: sentEmails,
    where: (db, org) => inArray(sentEmails.userId, ofUsers(db, org)),
  },
  {
    name: 'audit_log',
    table: auditLog,
    where: inOrg(auditLog.orgId),
    generated: ['id'],
  },
];

/**
 * Never carried: sign-in sessions and tokens (sign in again, make new tokens), API tokens, MFA
 * failure counters, config sets and their links (each instance keeps its own), import history,
 * AI agent session transcripts.
 */
export const NOT_CLONED = [
  'sessions',
  'refresh_tokens',
  'magic_links',
  'oidc_logins',
  'email_tokens',
  'mfa_failures',
  'api_tokens',
  'config_sets',
  'config_set_entries',
  'config_current',
  'transfer_links',
  'data_imports',
  'instance',
  'clone_backups',
  'system_logs',
  // Transcripts of AI agent sessions: kept 90 days where they were held, never copied.
  'agent_sessions',
];
