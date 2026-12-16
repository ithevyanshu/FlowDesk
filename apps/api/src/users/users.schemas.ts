import { z } from 'zod';
import { ROLES } from '../database/schema.js';
import { password } from '../auth/auth.schemas.js';

const roles = z.array(z.enum(ROLES)).min(1);

export const createUserSchema = z.object({
  email: z.email(),
  name: z.string().trim().min(1).max(200),
  password,
  roles: roles.default(['requester']),
});
export type CreateUserDto = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    roles,
    active: z.boolean(),
    password,
  })
  .partial();
export type UpdateUserDto = z.infer<typeof updateUserSchema>;

export const idSchema = z.uuid();
