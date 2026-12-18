import { z } from 'zod';
import { PRIORITIES, SUBTASK_STATUSES } from '../database/schema.js';

const custom = z.record(z.string().max(60), z.unknown());

export const createSubtaskSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(20_000).default(''),
    /** Defaults to the parent's priority. */
    priority: z.enum(PRIORITIES).optional(),
    assignedGroupId: z.uuid(),
    assigneeId: z.uuid().nullable().optional(),
    custom: custom.optional(),
  })
  .strict();
export type CreateSubtaskDto = z.infer<typeof createSubtaskSchema>;

export const updateSubtaskSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(20_000),
    priority: z.enum(PRIORITIES),
    assignedGroupId: z.uuid(),
    /** null: back to the group's queue. */
    assigneeId: z.uuid().nullable(),
    custom,
  })
  .partial()
  .strict();
export type UpdateSubtaskDto = z.infer<typeof updateSubtaskSchema>;

const list = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (v === undefined ? undefined : Array.isArray(v) ? v : typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(item).optional());

export const listSubtasksSchema = z.object({
  /** The parent ticket: its id or number. */
  parent: z.union([z.uuid(), z.string().regex(/^(INC|REQ)\d{7,}$/i)]).optional(),
  status: list(z.enum(SUBTASK_STATUSES)),
  /** 'open' lists every subtask still holding up its parent. */
  state: z.enum(['open', 'closed']).optional(),
  group: z.union([z.literal('mine'), z.uuid()]).optional(),
  assignee: z.union([z.literal('me'), z.literal('none'), z.uuid()]).optional(),
  q: z.string().trim().max(200).optional(),
  /** A condition filter, as an encoded query: see conditions.ts. */
  filter: z.string().max(4000).optional(),
  /** The column to sort by (SUBTASK_SORTS, or an added column's u_ key). */
  sort: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListSubtasksQuery = z.infer<typeof listSubtasksSchema>;

export const subtaskRefSchema = z.union([z.uuid(), z.string().regex(/^TASK\d{7,}$/i)]);

export const subtaskTransitionSchema = z.object({
  to: z.enum(SUBTASK_STATUSES),
  note: z.string().max(20_000).optional(),
});
export type SubtaskTransitionDto = z.infer<typeof subtaskTransitionSchema>;
