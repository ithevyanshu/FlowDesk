import { z } from 'zod';
import { ACCESS_TABLES, ACL_CONDITIONS, ACL_OPERATIONS, INSIDE_ROLES } from '../database/schema.js';

export const aclRuleSchema = z
  .object({
    table: z.enum(ACCESS_TABLES),
    operation: z.enum(ACL_OPERATIONS),
    field: z.string().max(40).nullable().optional(),
    /** Not customers: their access is fixed (customer-access.ts). */
    roles: z.array(z.enum(INSIDE_ROLES)).max(INSIDE_ROLES.length),
    condition: z.enum(ACL_CONDITIONS).optional(),
    description: z.string().max(500),
    active: z.boolean().optional(),
  })
  .strict();
export type AclRuleDto = z.infer<typeof aclRuleSchema>;

export const updateAclRuleSchema = aclRuleSchema.partial().strict();
export type UpdateAclRuleDto = z.infer<typeof updateAclRuleSchema>;

export const ruleIdSchema = z.uuid();
