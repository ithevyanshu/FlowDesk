import { z } from 'zod';

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
/** Values for the columns admins added, by key. */
const custom = z.record(z.string().max(60), z.unknown()).optional();

export const createGroupSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: optionalText(500),
  email: z.email().nullable().optional(),
  managerId: z.uuid().nullable().optional(),
  /** Hears of new tickets no rule routes. Set on one group, it's taken off the other. */
  triage: z.boolean().optional(),
  custom,
});
export type CreateGroupDto = z.infer<typeof createGroupSchema>;

export const updateGroupSchema = createGroupSchema.partial().strict();
export type UpdateGroupDto = z.infer<typeof updateGroupSchema>;

export const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: optionalText(500),
  defaultGroupId: z.uuid().nullable().optional(),
  custom,
});
export type CreateCategoryDto = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = createCategorySchema.extend({ active: z.boolean() }).partial().strict();
export type UpdateCategoryDto = z.infer<typeof updateCategorySchema>;

export const listCategoriesSchema = z.object({
  /** Admins only: include inactive categories. */
  all: z.enum(['true', 'false']).optional(),
});

export const uuidSchema = z.uuid();
