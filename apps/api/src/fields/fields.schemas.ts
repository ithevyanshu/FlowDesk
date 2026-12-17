import { z } from 'zod';
import { CUSTOM_FIELD_TYPES } from '../database/schema.js';
import { CUSTOM_TABLES } from './field-catalog.js';

const stateRule = z.object({ mandatory: z.boolean().optional(), hidden: z.boolean().optional() }).strict();

const settings = {
  active: z.boolean(),
  mandatory: z.boolean(),
  hidden: z.boolean(),
  /** Per state: what changes from the field's own setting. */
  states: z.record(z.string().max(40), stateRule),
  label: z.string().trim().min(1).max(80),
  options: z.array(z.string().trim().min(1).max(100)).max(50),
  help: z.string().trim().max(300),
};

export const newFieldSchema = z
  .object({ ...settings, type: z.enum(CUSTOM_FIELD_TYPES) })
  .partial()
  .required({ label: true, type: true })
  .strict()
  .refine((f) => f.type !== 'choice' || (f.options?.length ?? 0) >= 2, { message: 'A choice needs at least two options', path: ['options'] })
  .refine((f) => new Set(f.options ?? []).size === (f.options ?? []).length, { message: 'Each option once', path: ['options'] });
export type NewFieldDto = z.infer<typeof newFieldSchema>;

export const fieldSchema = z
  .object(settings)
  .partial()
  .strict()
  .refine((f) => new Set(f.options ?? []).size === (f.options ?? []).length, { message: 'Each option once', path: ['options'] });
export type FieldDto = z.infer<typeof fieldSchema>;

export const tableSchema = z.enum(CUSTOM_TABLES);
export const fieldKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/);
