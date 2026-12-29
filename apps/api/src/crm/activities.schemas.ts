import { z } from 'zod';
import { ACTIVITY_KINDS, CUSTOMER_ASKS } from '../database/schema.js';
import { companyRefSchema, paging } from './crm.schemas.js';
import { dealRefSchema } from './deals.schemas.js';

const about = {
  company: companyRefSchema.optional(),
  contact: z.uuid().optional(),
  deal: dealRefSchema.optional(),
};

const activity = {
  kind: z.enum(ACTIVITY_KINDS),
  title: z.string().trim().min(2).max(200),
  notes: z.string().trim().max(20_000),
  shared: z.boolean(),
  customerNote: z.string().trim().max(4000),
  dueDate: z.iso.date().nullable(),
  /** The day it was done; null: still to do. */
  doneOn: z.iso.date().nullable(),
  ownerId: z.uuid().nullable(),
  contactId: z.uuid().nullable(),
};
/** On a deal, or on a company, a contact or both. */
export const createActivitySchema = z
  .object({ ...z.object(activity).partial().shape, kind: activity.kind, title: activity.title, company: about.company, deal: about.deal })
  .strict()
  .refine((a) => a.deal || a.company || a.contactId, 'Say which company, contact or deal it’s about')
  .refine((a) => !(a.deal && a.company), 'A deal already says which company it’s about');
export type CreateActivityDto = z.infer<typeof createActivitySchema>;
export const updateActivitySchema = z.object(activity).partial().strict();
export type UpdateActivityDto = z.infer<typeof updateActivitySchema>;

export const listActivitiesSchema = z.object({
  ...about,
  owner: z.union([z.literal('me'), z.uuid()]).optional(),
  state: z.enum(['open', 'done']).optional(),
  /** Only those whose day has gone by. */
  overdue: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  /** Only what customers asked for in their portal. */
  asked: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  page: paging.page,
  pageSize: paging.pageSize,
});
export type ListActivitiesQuery = z.infer<typeof listActivitiesSchema>;
export const activityOwnersSchema = z.object(about);
export type ActivityOwnersQuery = z.infer<typeof activityOwnersSchema>;
/** What a customer sends from the CRM portal. */
export const askSchema = z.object({ about: z.enum(CUSTOMER_ASKS), title: z.string().trim().min(2).max(200), message: z.string().trim().max(4000).default('') }).strict();
export type AskDto = z.infer<typeof askSchema>;

export const activityIdSchema = z.uuid();
