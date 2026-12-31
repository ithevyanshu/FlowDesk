import { z } from 'zod';
import { CORRECTION_STATES, EMPLOYEE_STATUSES, EMPLOYMENT_TYPES } from '../database/schema.js';
import { normalizeEmail } from '../users/normalize-email.js';

export const EMPLOYEE_NUMBER = /^EMP\d{7,}$/i;
export const employeeRefSchema = z.union([z.uuid(), z.string().regex(EMPLOYEE_NUMBER, 'Choose an employee from the list')]);
export const idSchema = z.uuid();

const day = z.iso.date();
const employee = {
  name: z.string().trim().min(2).max(200),
  workEmail: z.email().max(320).transform(normalizeEmail).nullable(),
  workPhone: z.string().trim().max(60),
  jobTitle: z.string().trim().max(200),
  departmentId: z.uuid().nullable(),
  location: z.string().trim().max(200),
  /** By id or number. */
  manager: employeeRefSchema.nullable(),
  /** Their account here. It lets them see their own record, private details included. */
  userId: z.uuid().nullable(),
  type: z.enum(EMPLOYMENT_TYPES),
  status: z.enum(EMPLOYEE_STATUSES),
  joinedOn: day.nullable(),
  probationEndsOn: day.nullable(),
  lastWorkingDay: day.nullable(),
  /** Whose working days they follow; null for the workspace's. */
  calendarId: z.uuid().nullable(),
};
export const createEmployeeSchema = z.object(employee).partial().extend({ name: employee.name }).strict();
export type CreateEmployeeDto = z.infer<typeof createEmployeeSchema>;
export const fromAccountsSchema = z.object({ userIds: z.array(z.uuid()).min(1).max(500) }).strict();
export type FromAccountsDto = z.infer<typeof fromAccountsSchema>;
export const updateEmployeeSchema = z.object(employee).partial().strict();
export type UpdateEmployeeDto = z.infer<typeof updateEmployeeSchema>;

export const listEmployeesSchema = z.object({
  q: z.string().trim().max(200).optional(),
  department: z.uuid().optional(),
  /** `team`: only people below the person asking. */
  scope: z.enum(['all', 'team']).default('all'),
  /** Only HR sees more than those who work here now. */
  status: z.enum(['current', 'left', 'all']).default('current'),
  filter: z.string().max(4000).optional(),
  sort: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListEmployeesQuery = z.infer<typeof listEmployeesSchema>;

export const departmentSchema = z.object({ name: z.string().trim().min(2).max(120) }).strict();
export type DepartmentDto = z.infer<typeof departmentSchema>;

export const correctionSchema = z.object({ message: z.string().trim().min(3).max(4000) }).strict();
export type CorrectionDto = z.infer<typeof correctionSchema>;
export const decideSchema = z.object({ state: z.enum(['done', 'declined']), reply: z.string().trim().max(2000).default('') }).strict();
export type DecideDto = z.infer<typeof decideSchema>;
export const listCorrectionsSchema = z.object({ state: z.enum(CORRECTION_STATES).default('open') });
export type ListCorrectionsQuery = z.infer<typeof listCorrectionsSchema>;

export const importEmployeesSchema = z.object({ csv: z.string().max(200_000), dryRun: z.boolean().default(false) }).strict();
export type ImportEmployeesDto = z.infer<typeof importEmployeesSchema>;
