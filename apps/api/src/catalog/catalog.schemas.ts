import { z } from 'zod';
import { PRIORITIES, VISIBILITIES } from '../database/schema.js';

export const MAX_APPROVAL_STEPS = 5;

const field = z
  .object({
    key: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{0,39}$/, 'Field keys are lower-case letters, digits and underscores'),
    label: z.string().trim().min(1).max(100),
    type: z.enum(['text', 'textarea', 'number', 'select', 'date', 'checkbox']),
    required: z.boolean().optional(),
    options: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  })
  .refine((f) => f.type !== 'select' || (f.options?.length ?? 0) >= 2, {
    message: 'A list needs at least two options',
    path: ['options'],
  })
  .transform(({ options, ...f }) => (f.type === 'select' ? { ...f, options } : f));

/** A catalog item's form: config sets check incoming forms with it too. */
export const formFieldsSchema = z
  .array(field)
  .max(20)
  .refine((list) => new Set(list.map((f) => f.key)).size === list.length, 'Each field needs its own key');

const approverIds = z
  .array(z.uuid())
  .max(MAX_APPROVAL_STEPS)
  .refine((ids) => new Set(ids).size === ids.length, 'An approver can appear only once in the chain');

const item = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(1000).nullable().optional(),
  categoryId: z.uuid().nullable().optional(),
  fulfilmentGroupId: z.uuid().nullable().optional(),
  defaultPriority: z.enum(PRIORITIES).optional(),
  requiresApproval: z.boolean().optional(),
  /** The approval chain, in order. */
  approverIds: approverIds.optional(),
  formFields: formFieldsSchema.optional(),
  active: z.boolean().optional(),
  /** Internal unless it says customers may ask for it too. */
  visibility: z.enum(VISIBILITIES).optional(),
  /** Values for the columns admins added, by key. */
  custom: z.record(z.string().max(60), z.unknown()).optional(),
});

export const createCatalogItemSchema = item;
export type CreateCatalogItemDto = z.infer<typeof createCatalogItemSchema>;

export const updateCatalogItemSchema = item.partial().strict();
export type UpdateCatalogItemDto = z.infer<typeof updateCatalogItemSchema>;

export const listCatalogSchema = z.object({ all: z.enum(['true', 'false']).optional() });

export const uuidSchema = z.uuid();
