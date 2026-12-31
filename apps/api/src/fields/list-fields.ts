// The fields a list can show, sort and filter by beyond its usual columns: the ones field-catalog.ts
// marks `listed`. A row carries them in `more`, by key.
import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { FilterFields } from '../conditions/conditions.js';
import {
  assets,
  AVAILABILITY,
  catalogItems,
  categories,
  CHANGE_OUTCOMES,
  changes,
  changeTemplates,
  companies,
  contacts,
  deals,
  groups,
  kbArticles,
  PRIORITIES,
  problems,
  slaPolicies,
  subtasks,
  tickets,
  users,
  VISIBILITIES,
} from '../database/schema.js';
import type { CustomTable } from './field-catalog.js';

const text = (expr: AnyColumn | SQL) => ({ kind: 'text' as const, expr });
const date = (expr: AnyColumn) => ({ kind: 'date' as const, expr });
const yes = (expr: AnyColumn) => ({ kind: 'boolean' as const, expr });
const choice = (expr: AnyColumn, choices: readonly string[]) => ({ kind: 'choice' as const, expr, choices });
const user = (id: AnyColumn) => text(sql`(select ${users.name} from ${users} where ${users.id} = ${id})`);
/** Every record's id, so a list can be filtered to one. */
const sysId = (id: AnyColumn) => text(sql`${id}::text`);

const ticket = {
  sys_id: sysId(tickets.id),
  description: text(tickets.description),
  hold_reason: text(tickets.onHoldReason),
  resolution_note: text(tickets.resolutionNote),
  first_response: date(tickets.firstRespondedAt),
  resolved: date(tickets.resolvedAt),
  closed: date(tickets.closedAt),
  created_by: user(tickets.createdById),
  problem: text(sql`(select ${problems.number} from ${problems} where ${problems.id} = ${tickets.problemId})`),
  catalog_item: text(sql`(select ${catalogItems.name} from ${catalogItems} where ${catalogItems.id} = ${tickets.catalogItemId})`),
  rejection_reason: text(tickets.rejectionReason),
};

export const LIST_FIELDS = {
  // One list shows both: a request has no problem, an incident no catalog item.
  incidents: ticket,
  requests: ticket,
  subtasks: {
    sys_id: sysId(subtasks.id),
    description: text(subtasks.description),
    hold_reason: text(subtasks.onHoldReason),
    close_note: text(subtasks.closeNote),
    created_by: user(subtasks.createdById),
  },
  problems: {
    sys_id: sysId(problems.id),
    description: text(problems.description),
    root_cause: text(problems.rootCause),
    workaround: text(problems.workaround),
    article: text(sql`(select ${kbArticles.title} from ${kbArticles} where ${kbArticles.id} = ${problems.articleId})`),
    resolution_note: text(problems.resolutionNote),
    closed: date(problems.closedAt),
    created_by: user(problems.createdById),
  },
  changes: {
    sys_id: sysId(changes.id),
    description: text(changes.description),
    implementation_plan: text(changes.implementationPlan),
    backout_plan: text(changes.backoutPlan),
    test_plan: text(changes.testPlan),
    template: text(sql`(select ${changeTemplates.name} from ${changeTemplates} where ${changeTemplates.id} = ${changes.templateId})`),
    override_reason: text(changes.overrideReason),
    outcome: choice(changes.outcome, CHANGE_OUTCOMES),
    close_note: text(changes.closeNote),
    started: date(changes.startedAt),
    finished: date(changes.finishedAt),
    closed: date(changes.closedAt),
    created_by: user(changes.createdById),
  },
  assets: { sys_id: sysId(assets.id), description: text(assets.description), created_by: user(assets.createdById) },
  companies: { sys_id: sysId(companies.id), address: text(companies.address), description: text(companies.description), created_by: user(companies.createdById) },
  contacts: {
    sys_id: sysId(contacts.id),
    account: user(contacts.userId),
    notes: text(contacts.notes),
    active: yes(contacts.active),
    no_email: yes(contacts.noEmail),
    no_phone: yes(contacts.noPhone),
    company_tickets: yes(contacts.seesCompanyTickets),
    erased: date(contacts.erasedAt),
    created_by: user(contacts.createdById),
  },
  deals: { sys_id: sysId(deals.id), description: text(deals.description), lost_reason: text(deals.lostReason), created_by: user(deals.createdById) },
  users: { availability: choice(users.availability, AVAILABILITY), opened: date(users.createdAt), updated: date(users.updatedAt) },
  groups: { description: text(groups.description), triage: yes(groups.triage), opened: date(groups.createdAt), updated: date(groups.updatedAt) },
  categories: { description: text(categories.description), sort_order: { kind: 'number' as const, expr: categories.sortOrder } },
  catalog: {
    description: text(catalogItems.description),
    default_priority: choice(catalogItems.defaultPriority, PRIORITIES),
    visibility: choice(catalogItems.visibility, VISIBILITIES),
    opened: date(catalogItems.createdAt),
    updated: date(catalogItems.updatedAt),
  },
  slas: { opened: date(slaPolicies.createdAt), updated: date(slaPolicies.updatedAt) },
} satisfies Partial<Record<CustomTable, FilterFields>>;

/** These fields without the ones named, for someone who may not see where they come from. */
export const without = (fields: FilterFields, ...keys: string[]): FilterFields => Object.fromEntries(Object.entries(fields).filter(([k]) => !keys.includes(k)));

/** What a list selects as `more`. Long text is cut: a cell shows its start. */
export const moreOf = (fields: FilterFields) =>
  Object.fromEntries(
    Object.entries(fields)
      .filter(([k]) => k !== 'sys_id')
      .map(([k, f]) => [k, f.kind === 'text' ? sql`left(${f.expr}, 300)` : f.expr]),
    // Columns keep their own types when read; drizzle's types only take one kind in a map.
  ) as Record<string, SQL<unknown>>;

/** What a list sorts by. */
export const sortsOf = (fields: FilterFields): Record<string, AnyColumn | SQL> => Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.expr]));
