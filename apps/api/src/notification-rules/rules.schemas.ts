import { z } from 'zod';
import { INSIDE_ROLES, RULE_TABLES, type RuleTable } from '../database/schema.js';
import { peopleOf, unknownWord, wordsOf } from './rule-tables.js';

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

export const ruleFields = {
  name: z.string().trim().min(2, 'Give the rule a name').max(80),
  table: z.enum(RULE_TABLES),
  conditions: z.string().max(4000).default(''),
  recipients,
  subject: z.string().trim().min(1, 'Write a subject').max(150),
  message: z.string().trim().max(2000).default(''),
  byEmail: z.boolean().default(true),
  inApp: z.boolean().default(true),
  repeatHours: z.number().int().min(1).max(24 * 90).nullable().default(null),
  tellExisting: z.boolean().default(false),
  active: z.boolean().default(true),
};

/** What must hold whichever way a rule comes in: the page, or a config set. */
export function ruleProblem(r: { table: RuleTable; recipients: { people: string[]; userIds: unknown[]; groupIds: unknown[]; roles: unknown[] }; subject: string; message: string; byEmail: boolean; inApp: boolean }): string | null {
  const { people, userIds, groupIds, roles } = r.recipients;
  if (!people.length && !userIds.length && !groupIds.length && !roles.length) return 'Choose who to tell';
  const known = peopleOf(r.table).map((p) => p.key);
  const stranger = people.find((p) => !known.includes(p));
  if (stranger) return `These records have no "${stranger}" to tell`;
  if (!r.byEmail && !r.inApp) return 'Choose email, the bell, or both';
  const words = wordsOf(r.table);
  const word = unknownWord(r.subject, words) ?? unknownWord(r.message, words);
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
