import { z } from 'zod';
import { AVAILABILITY, INSIDE_ROLES } from '../database/schema.js';
import { password } from '../auth/auth.schemas.js';

/** Not customer: that comes with portal access, from the contact's page. */
const roles = z.array(z.enum(INSIDE_ROLES)).min(1);

export const createUserSchema = z.object({
  email: z.email(),
  name: z.string().trim().min(1).max(200),
  password,
  roles: roles.default(['requester']),
  /** Values for the columns admins added, by key. */
  custom: z.record(z.string().max(60), z.unknown()).optional(),
});
export type CreateUserDto = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    roles,
    active: z.boolean(),
    password,
    custom: z.record(z.string().max(60), z.unknown()),
  })
  .partial();
export type UpdateUserDto = z.infer<typeof updateUserSchema>;

export const idSchema = z.uuid();

export const importUsersSchema = z.object({
  /** The CSV file's text: name, email, roles (separated by ;), group. */
  csv: z.string().max(200_000),
  /** Check the file and report who would be created, without creating anyone. */
  dryRun: z.boolean().default(false),
});
export type ImportUsersDto = z.infer<typeof importUsersSchema>;

export const updateMeSchema = z.object({ availability: z.enum(AVAILABILITY) });
export type UpdateMeDto = z.infer<typeof updateMeSchema>;
