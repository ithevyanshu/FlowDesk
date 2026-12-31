// What a clone carries, table by table, in the order rows go back in (what's pointed at first).
import { eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  mfaAuthenticators,
  mfaRecoveryCodes,
} from '../database/auth-schema.js';
import type { Db } from '../database/db.js';
import {
  activities,
  aclRules,
  aiAgents,
  approvals,
  attachments,
  auditLog,
  blackoutWindows,
  businessCalendars,
  catalogItemApprovers,
  catalogItems,
  categories,
  assetClasses,
  assetLinks,
  assetRelations,
  assets,
  changeProblems,
  changes,
  changeSettings,
  changeTemplates,
  changeTickets,
  companies,
  contacts,
  deals,
  invoiceSeries,
  salesDocuments,
  salesPayments,
  dealStages,
  groupMembers,
  groups,
  holidays,
  kbArticles,
  listLayouts,
  menuSections,
  notificationRules,
  organisations,
  savedReports,
  problems,
  sentEmails,
  slaPolicies,
  subtasks,
  tableFields,
  ticketComments,
  ticketSlas,
  timeEntries,
  services,
  statusNotices,
  noticeServices,
  noticeUpdates,
  serviceSubscriptions,
  tickets,
  ticketAffected,
  ticketLinks,
  ticketMerges,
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
const ofChanges = (db: Db, org: string) =>
  db.select({ id: changes.id }).from(changes).where(eq(changes.orgId, org));
const ofAssets = (db: Db, org: string) =>
  db.select({ id: assets.id }).from(assets).where(eq(assets.orgId, org));
const ofServices = (db: Db, org: string) =>
  db.select({ id: services.id }).from(services).where(eq(services.orgId, org));
const ofNotices = (db: Db, org: string) =>
  db
    .select({ id: statusNotices.id })
    .from(statusNotices)
    .where(eq(statusNotices.orgId, org));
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
  {
    name: 'menu_sections',
    table: menuSections,
    where: inOrg(menuSections.orgId),
  },
  {
    name: 'notification_rules',
    table: notificationRules,
    where: inOrg(notificationRules.orgId),
  },
  { name: 'saved_reports', table: savedReports, where: inOrg(savedReports.orgId) },
  { name: 'ai_agents', table: aiAgents, where: inOrg(aiAgents.orgId) },
  { name: 'topics', table: topics, where: inOrg(topics.orgId) },
  { name: 'kb_articles', table: kbArticles, where: inOrg(kbArticles.orgId) },
  // Before the tickets and assets that name them.
  { name: 'companies', table: companies, where: inOrg(companies.orgId) },
  { name: 'contacts', table: contacts, where: inOrg(contacts.orgId) },
  { name: 'deal_stages', table: dealStages, where: inOrg(dealStages.orgId) },
  { name: 'deals', table: deals, where: inOrg(deals.orgId) },
  { name: 'sales_documents', table: salesDocuments, where: inOrg(salesDocuments.orgId) },
  { name: 'sales_payments', table: salesPayments, where: inOrg(salesPayments.orgId) },
  { name: 'invoice_series', table: invoiceSeries, where: inOrg(invoiceSeries.orgId) },
  { name: 'activities', table: activities, where: inOrg(activities.orgId) },
  { name: 'problems', table: problems, where: inOrg(problems.orgId) },
  { name: 'tickets', table: tickets, where: inOrg(tickets.orgId) },
  {
    name: 'change_templates',
    table: changeTemplates,
    where: inOrg(changeTemplates.orgId),
  },
  { name: 'changes', table: changes, where: inOrg(changes.orgId) },
  {
    name: 'change_tickets',
    table: changeTickets,
    where: (db, org) => inArray(changeTickets.changeId, ofChanges(db, org)),
  },
  {
    name: 'change_problems',
    table: changeProblems,
    where: (db, org) => inArray(changeProblems.changeId, ofChanges(db, org)),
  },
  {
    name: 'asset_classes',
    table: assetClasses,
    where: inOrg(assetClasses.orgId),
  },
  { name: 'assets', table: assets, where: inOrg(assets.orgId) },
  {
    name: 'asset_relations',
    table: assetRelations,
    where: (db, org) => inArray(assetRelations.fromId, ofAssets(db, org)),
  },
  {
    name: 'asset_links',
    table: assetLinks,
    where: (db, org) => inArray(assetLinks.assetId, ofAssets(db, org)),
  },
  {
    name: 'blackout_windows',
    table: blackoutWindows,
    where: inOrg(blackoutWindows.orgId),
  },
  {
    name: 'change_settings',
    table: changeSettings,
    where: inOrg(changeSettings.orgId),
  },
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
    where: (db, org) =>
      or(
        inArray(approvals.ticketId, ofTickets(db, org)),
        inArray(approvals.changeId, ofChanges(db, org)),
      )!,
  },
  {
    name: 'ticket_links',
    table: ticketLinks,
    where: (db, org) => inArray(ticketLinks.childId, ofTickets(db, org)),
  },
  {
    name: 'ticket_merges',
    table: ticketMerges,
    where: (db, org) => inArray(ticketMerges.duplicateId, ofTickets(db, org)),
  },
  {
    name: 'ticket_affected',
    table: ticketAffected,
    where: (db, org) => inArray(ticketAffected.ticketId, ofTickets(db, org)),
  },
  { name: 'services', table: services, where: inOrg(services.orgId) },
  {
    name: 'status_notices',
    table: statusNotices,
    where: inOrg(statusNotices.orgId),
  },
  {
    name: 'notice_services',
    table: noticeServices,
    where: (db, org) => inArray(noticeServices.noticeId, ofNotices(db, org)),
  },
  {
    name: 'notice_updates',
    table: noticeUpdates,
    where: (db, org) => inArray(noticeUpdates.noticeId, ofNotices(db, org)),
  },
  {
    name: 'service_subscriptions',
    table: serviceSubscriptions,
    where: (db, org) =>
      inArray(serviceSubscriptions.serviceId, ofServices(db, org)),
  },
  { name: 'subtasks', table: subtasks, where: inOrg(subtasks.orgId) },
  { name: 'time_entries', table: timeEntries, where: inOrg(timeEntries.orgId) },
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
  // Workspaces asked for and not made yet.
  'sign_ups',
  'config_sets',
  'config_set_entries',
  'config_current',
  'transfer_links',
  'data_imports',
  'instance',
  'clone_backups',
  // Ways in to and out of this workspace: a copy must not have them.
  'pull_keys',
  'connections',
  'webhooks',
  'webhook_deliveries',
  'rest_requests',
  'rest_methods',
  'rest_calls',
  'system_logs',
  // What the rules here noticed, and told people: a copy's rules start afresh.
  'notification_matches',
  'rule_runs',
  'notifications',
  // Transcripts of AI agent sessions: kept 90 days where they were held, never copied.
  'agent_sessions',
  // The support mailbox: two workspaces reading one would each raise the same tickets.
  'mailboxes',
  'inbound_emails',
  'email_threads',
  // Timers running at the moment: they're the person's, here and now.
  'timers',
  // Employee records stay where HR keeps them.
  'departments',
  'employees',
  'employee_private',
  'employee_corrections',
  'hr_log',
  'hr_settings',
  'leave_types',
  'leave_requests',
  'leave_entries',
  'checklist_templates',
  'checklists',
  'checklist_tasks',
  'hr_documents',
  'attendance_days',
  'attendance_corrections',
  'pay_rates',
  'pay_components',
  'salaries',
  'pay_runs',
  'pay_extras',
  'pay_slips',
  'goals',
  'review_cycles',
  'reviews',
  'job_openings',
  'candidates',
  'candidate_notes',
  'interviews',
  'interviewers',
];
