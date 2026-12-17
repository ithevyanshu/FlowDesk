import { z } from 'zod';
import { ACCESS_LEVELS, ACCESS_TABLES, ROLES } from '../database/schema.js';

export const updateAccessSchema = z.object({
  rules: z
    .array(z.object({ table: z.enum(ACCESS_TABLES), role: z.enum(ROLES), level: z.enum(ACCESS_LEVELS) }))
    .max(ACCESS_TABLES.length * ROLES.length),
});
export type UpdateAccessDto = z.infer<typeof updateAccessSchema>;
