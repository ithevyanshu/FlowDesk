import { z } from 'zod';
import { CHECKLIST_KINDS, TASK_OWNERS } from '../../database/schema.js';
import { employeeRefSchema } from '../hr.schemas.js';

export const stepSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    owner: z.enum(TASK_OWNERS),
    /** From the first or last day: -3 is three days before it. */
    days: z.number().int().min(-120).max(365),
    /** For IT's: the group that gets the subtask. */
    groupId: z.uuid().nullable().default(null),
  })
  .strict()
  .refine((s) => s.owner !== 'it' || s.groupId, { message: 'Choose the group that does it', path: ['groupId'] });
export const templateSchema = z.object({ kind: z.enum(CHECKLIST_KINDS), name: z.string().trim().min(2).max(120), steps: z.array(stepSchema).min(1).max(50), active: z.boolean().default(true) }).strict();
export type TemplateDto = z.infer<typeof templateSchema>;
export const starterSchema = z.object({ groupId: z.uuid() }).strict();
export const startChecklistSchema = z.object({ templateId: z.uuid(), day: z.iso.date().optional() }).strict();
export type StartChecklistDto = z.infer<typeof startChecklistSchema>;
export const taskDoneSchema = z.object({ done: z.boolean() }).strict();
export const moveReportsSchema = z.object({ manager: employeeRefSchema }).strict();
export const deleteEmployeeSchema = z.object({ number: z.string().trim().max(20) }).strict();
