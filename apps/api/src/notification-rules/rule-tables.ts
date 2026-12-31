// What a rule needs to know of each table: its columns, the people on a record, and where it opens.
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { sql, type SQL } from 'drizzle-orm';
import { ASSET_STATUSES, assets, changes, companies, contacts, deals, dealStages, groups, problems, subtasks, tickets, type RuleActions, type RuleTable } from '../database/schema.js';

/** What a rule can do to a record. `assignee` is the owner, on tables whose records have one. */
export type RuleAct = 'group' | 'assignee' | 'priority' | 'status' | 'fields' | 'subtask' | 'note' | 'request';

export interface RuleTableInfo {
  /** For several of its records, in a sentence: "7 incidents". */
  label: string;
  table: PgTable;
  id: AnyPgColumn;
  /** The list in the web app; a record is at /{path}/{ref}. */
  path: string;
  listPath: string;
  ref: AnyPgColumn;
  /** What {{number}} and the like say. */
  words: { number?: AnyPgColumn; title: AnyPgColumn; status?: AnyPgColumn | SQL; priority?: AnyPgColumn };
  /** The people on a record who can be told, by key. */
  people: Record<string, { label: string; id: AnyPgColumn | SQL }>;
  /** Its group: the group's members, and its manager, can be told. */
  group?: AnyPgColumn;
  acts: RuleAct[];
}

const createdBy = (id: AnyPgColumn) => ({ created_by: { label: 'Whoever created it', id } });
const assignee = (id: AnyPgColumn) => ({ assignee: { label: 'Whoever it’s assigned to', id } });
const managerOf = (group: AnyPgColumn) => ({ group_manager: { label: 'The group’s manager', id: sql`(select ${groups.managerId} from ${groups} where ${groups.id} = ${group})` } });

const ticketTable = (label: string, listPath: string): RuleTableInfo => ({
  label,
  table: tickets,
  id: tickets.id,
  path: 'tickets',
  listPath,
  ref: tickets.number,
  words: { number: tickets.number, title: tickets.title, status: tickets.status, priority: tickets.priority },
  people: { ...assignee(tickets.assigneeId), requester: { label: 'The requester', id: tickets.requesterId }, ...managerOf(tickets.assignedGroupId), ...createdBy(tickets.createdById) },
  group: tickets.assignedGroupId,
  acts: ['group', 'assignee', 'priority', 'status', 'fields', 'subtask', 'note', 'request'],
});

export const RULE_TABLE_INFO: Record<RuleTable, RuleTableInfo> = {
  incidents: ticketTable('incidents', '/incidents'),
  requests: ticketTable('service requests', '/requests'),
  subtasks: {
    label: 'subtasks',
    table: subtasks,
    id: subtasks.id,
    path: 'subtasks',
    listPath: '/subtasks',
    ref: subtasks.number,
    words: { number: subtasks.number, title: subtasks.title, status: subtasks.status, priority: subtasks.priority },
    people: { ...assignee(subtasks.assigneeId), ...managerOf(subtasks.assignedGroupId), ...createdBy(subtasks.createdById) },
    group: subtasks.assignedGroupId,
    acts: ['group', 'assignee', 'priority', 'fields', 'request'],
  },
  problems: {
    label: 'problems',
    table: problems,
    id: problems.id,
    path: 'problems',
    listPath: '/problems',
    ref: problems.number,
    words: { number: problems.number, title: problems.title, status: problems.status, priority: problems.priority },
    people: { ...assignee(problems.assigneeId), ...managerOf(problems.assignedGroupId), ...createdBy(problems.createdById) },
    group: problems.assignedGroupId,
    acts: ['group', 'assignee', 'priority', 'fields', 'request'],
  },
  changes: {
    label: 'changes',
    table: changes,
    id: changes.id,
    path: 'changes',
    listPath: '/changes',
    ref: changes.number,
    words: { number: changes.number, title: changes.title, status: changes.status },
    people: { ...assignee(changes.assigneeId), ...managerOf(changes.assignedGroupId), ...createdBy(changes.createdById) },
    group: changes.assignedGroupId,
    acts: ['group', 'assignee', 'fields', 'request'],
  },
  assets: {
    label: 'assets',
    table: assets,
    id: assets.id,
    path: 'assets',
    listPath: '/assets',
    ref: assets.tag,
    words: { number: assets.tag, title: assets.name, status: assets.status },
    people: { owner: { label: 'Whoever has it', id: assets.ownerId }, ...managerOf(assets.supportGroupId), ...createdBy(assets.createdById) },
    group: assets.supportGroupId,
    acts: ['group', 'assignee', 'status', 'fields', 'request'],
  },
  companies: {
    label: 'companies',
    table: companies,
    id: companies.id,
    path: 'companies',
    listPath: '/companies',
    ref: companies.number,
    words: { number: companies.number, title: companies.name, status: companies.status },
    people: { owner: { label: 'Its owner', id: companies.ownerId }, ...createdBy(companies.createdById) },
    acts: ['assignee', 'fields', 'request'],
  },
  contacts: {
    label: 'contacts',
    table: contacts,
    id: contacts.id,
    path: 'contacts',
    listPath: '/contacts',
    ref: contacts.id,
    words: { title: contacts.name },
    people: { owner: { label: 'Their company’s owner', id: sql`(select ${companies.ownerId} from ${companies} where ${companies.id} = ${contacts.companyId})` }, ...createdBy(contacts.createdById) },
    acts: ['fields', 'request'],
  },
  deals: {
    label: 'deals',
    table: deals,
    id: deals.id,
    path: 'deals',
    listPath: '/deals',
    ref: deals.number,
    words: { number: deals.number, title: deals.title, status: sql`(select ${dealStages.name} from ${dealStages} where ${dealStages.id} = ${deals.stageId})` },
    people: { owner: { label: 'Its owner', id: deals.ownerId }, ...createdBy(deals.createdById) },
    acts: ['assignee', 'fields', 'request'],
  },
};

/** The people who can be told about a table's records, by key, the group's members among them. */
export const peopleOf = (table: RuleTable) => {
  const { people, group } = RULE_TABLE_INFO[table];
  return [...Object.entries(people).map(([key, p]) => ({ key, label: p.label })), ...(group ? [{ key: 'group', label: 'Everyone in its group' }] : [])];
};
/** The statuses a rule can move a record to. Tickets only get there from In progress, as when a person does it. */
export const statusesOf = (table: RuleTable): readonly string[] => (table === 'incidents' || table === 'requests' ? ['on_hold', 'resolved'] : table === 'assets' ? ASSET_STATUSES : []);
/** The things these actions do, by the names tables list them under. */
export const actsIn = (a: RuleActions): RuleAct[] =>
  (
    [
      ['group', a.groupId],
      ['assignee', a.assigneeId],
      ['priority', a.priority],
      ['status', a.status],
      ['fields', a.fields.length],
      ['subtask', a.subtask],
      ['note', a.note],
      ['request', a.request],
    ] as [RuleAct, unknown][]
  )
    .filter(([, given]) => !!given)
    .map(([act]) => act);
export const doesSomething = (a: RuleActions) => actsIn(a).length > 0;
/** The words in double braces a table's messages can use. */
export const wordsOf = (table: RuleTable) => Object.keys(RULE_TABLE_INFO[table].words);

const WORD = /\{\{\s*([^{}]*?)\s*\}\}/g;
/** The first {{word}} in a text that isn't one of these, or null. */
export const unknownWord = (text: string, words: string[]) => [...text.matchAll(WORD)].map((m) => m[1]).find((w) => !words.includes(w)) ?? null;
export const fillWords = (text: string, values: Record<string, string>) => text.replace(WORD, (_, w: string) => values[w] ?? '');
/** in_progress as people read it: In progress. */
export const readable = (value: unknown) => {
  const text = String(value ?? '').replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};
