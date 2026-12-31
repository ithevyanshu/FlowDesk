import { z } from 'zod';
import { INSIDE_ROLES, PRIORITIES, RULE_TABLES, type RuleActions, type RuleTable } from '../database/schema.js';
import { actsIn, doesSomething, peopleOf, RULE_TABLE_INFO, statusesOf, unknownWord, wordsOf } from './rule-tables.js';

/** Told by role: everyone but plain requesters, who can be told about their own as the requester. */
export const TOLD_ROLES = INSIDE_ROLES.filter((r) => r !== 'requester');

const recipients = z
  .object({
    people: z.array(z.string().max(40)).max(10),
    userIds: z.array(z.uuid()).max(50),
    groupIds: z.array(z.uuid()).max(20),
    roles: z.array(z.enum(TOLD_ROLES as [(typeof TOLD_ROLES)[number], ...(typeof TOLD_ROLES)[number][]])).max(TOLD_ROLES.length),
  })
  .strict();

/** The parts of the actions that don't point at a group or a person: config sets name those. */
export const actionFields = {
  priority: z.enum(PRIORITIES).nullable().default(null),
  status: z.string().max(40).nullable().default(null),
  statusNote: z.string().trim().max(2000).default(''),
  fields: z
    .array(z.object({ key: z.string().max(60), value: z.union([z.string().max(1000), z.number(), z.boolean()]) }).strict())
    .max(20)
    .default([]),
  note: z.string().trim().max(2000).default(''),
};
/** What a rule sends with a REST request, but for which one: config sets name that. */
export const requestFields = { values: z.record(z.string().max(60), z.string().max(2000)).default({}), note: z.boolean().default(false) };
const subtaskTitle = z.string().trim().min(3, 'Give the subtask a title of 3 characters or more').max(200);
export const actionsSchema = z
  .object({ ...actionFields, groupId: z.uuid().nullable().default(null), assigneeId: z.uuid().nullable().default(null), subtask: z.object({ title: subtaskTitle, groupId: z.uuid('Choose a group for the subtask') }).strict().nullable().default(null), request: z.object({ ...requestFields, methodId: z.uuid('Choose a REST request') }).strict().nullable().optional() })
  .strict();

export const ruleFields = {
  name: z.string().trim().min(2, 'Give the rule a name').max(80),
  table: z.enum(RULE_TABLES),
  conditions: z.string().max(4000).default(''),
  recipients,
  /** Needed when someone is told. */
  subject: z.string().trim().max(150).default(''),
  message: z.string().trim().max(2000).default(''),
  byEmail: z.boolean().default(true),
  inApp: z.boolean().default(true),
  repeatHours: z.number().int().min(1).max(24 * 90).nullable().default(null),
  tellExisting: z.boolean().default(false),
  actions: actionsSchema.default({ groupId: null, assigneeId: null, priority: null, status: null, statusNote: '', fields: [], subtask: null, note: '' }),
  active: z.boolean().default(true),
};

/** What must hold whichever way a rule comes in: the page, or a config set. */
export function ruleProblem(r: { table: RuleTable; recipients: { people: string[]; userIds: unknown[]; groupIds: unknown[]; roles: unknown[] }; subject: string; message: string; byEmail: boolean; inApp: boolean; actions: RuleActions }): string | null {
  const { people, userIds, groupIds, roles } = r.recipients;
  const wrong = actionProblem(r.table, r.actions);
  if (wrong) return wrong;
  const tells = people.length || userIds.length || groupIds.length || roles.length;
  if (!tells && !doesSomething(r.actions)) return 'Choose who to tell, or what the rule changes';
  const known = peopleOf(r.table).map((p) => p.key);
  const stranger = people.find((p) => !known.includes(p));
  if (stranger) return `These records have no "${stranger}" to tell`;
  if (tells && !r.subject) return 'Write a subject';
  if (tells && !r.byEmail && !r.inApp) return 'Choose email, the bell, or both';
  const words = wordsOf(r.table);
  const word = unknownWord(r.subject, words) ?? unknownWord(r.message, words);
  return word === null ? null : `There’s no {{${word}}} for these records. Use ${words.map((w) => `{{${w}}}`).join(', ')}`;
}

function actionProblem(table: RuleTable, a: RuleActions): string | null {
  const { acts, label } = RULE_TABLE_INFO[table];
  const extra = actsIn(a).find((act) => !acts.includes(act));
  if (extra) return `A rule can’t set the ${extra} of ${label}`;
  if (a.status && !statusesOf(table).includes(a.status)) return `A rule can’t move ${label} to “${a.status}”`;
  if (a.status && table !== 'assets' && !a.statusNote) return a.status === 'resolved' ? 'Write the resolution the requester will read' : 'Write why it’s on hold';
  if (new Set(a.fields.map((f) => f.key)).size !== a.fields.length) return 'Each field can be set once';
  if (a.request?.note && !acts.includes('note')) return `The answer can’t be added to ${label} as a work note`;
  const words = wordsOf(table);
  const word = [a.note, a.subtask?.title ?? '', ...Object.values(a.request?.values ?? {})].map((text) => unknownWord(text, words)).find((w) => w !== null) ?? null;
  return word === null ? null : `There’s no {{${word}}} for these records. Use ${words.map((w) => `{{${w}}}`).join(', ')}`;
}

export const ruleSchema = z
  .object(ruleFields)
  .strict()
  .superRefine((r, ctx) => {
    const problem = ruleProblem(r);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });
export type RuleDto = z.infer<typeof ruleSchema>;
export const switchSchema = z.object({ active: z.boolean() }).strict();
export const previewSchema = z.object({ table: z.enum(RULE_TABLES), conditions: z.string().max(4000).default('') }).strict();
export type PreviewDto = z.infer<typeof previewSchema>;
export const readSchema = z.object({ ids: z.array(z.uuid()).min(1).max(100).optional() }).strict();
