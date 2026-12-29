import { z } from 'zod';
import { EMPLOYMENT_TYPES, LEAVE_ACCRUALS, LEAVE_STATES } from '../../database/schema.js';
import { employeeRefSchema } from '../hr.schemas.js';

const day = z.iso.date();
const days = z.number().min(0).max(366).multipleOf(0.01);
const type = {
  name: z.string().trim().min(2).max(80),
  paid: z.boolean(),
  accrual: z.enum(LEAVE_ACCRUALS),
  yearlyDays: days,
  carryForwardDays: days,
  halfDays: z.boolean(),
  documentNeeded: z.boolean(),
  employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES)).min(1),
  active: z.boolean(),
};
export const createLeaveTypeSchema = z.object(type).partial().extend({ name: type.name }).strict();
export type CreateLeaveTypeDto = z.infer<typeof createLeaveTypeSchema>;
export const updateLeaveTypeSchema = z.object(type).partial().strict();
export type UpdateLeaveTypeDto = z.infer<typeof updateLeaveTypeSchema>;

const span = { typeId: z.uuid(), fromDay: day, toDay: day, halfStart: z.boolean().default(false), halfEnd: z.boolean().default(false) };
export const leaveSpanSchema = z.object({ ...span, employee: employeeRefSchema.optional() }).strict();
export type LeaveSpanDto = z.infer<typeof leaveSpanSchema>;
/** `employee`: HR enters leave for someone, approved as it's entered. */
export const askLeaveSchema = z.object({ ...span, reason: z.string().trim().max(2000).default(''), employee: employeeRefSchema.optional() }).strict();
export type AskLeaveDto = z.infer<typeof askLeaveSchema>;
export const decideLeaveSchema = z
  .object({ decision: z.enum(['approve', 'decline']), note: z.string().trim().max(2000).default('') })
  .strict();
export type DecideLeaveDto = z.infer<typeof decideLeaveSchema>;
export const listLeaveSchema = z.object({ state: z.enum(LEAVE_STATES).default('pending') });
export const leaveRangeSchema = z.object({ from: day, to: day }).refine((r) => r.from <= r.to && Date.parse(r.to) - Date.parse(r.from) < 100 * 86_400_000, 'Choose at most 100 days');
export const adjustLeaveSchema = z.object({ typeId: z.uuid(), days: z.number().min(-366).max(366).multipleOf(0.01).refine((n) => n !== 0, 'Enter some days'), reason: z.string().trim().min(3).max(500) }).strict();
export type AdjustLeaveDto = z.infer<typeof adjustLeaveSchema>;
export const standInSchema = z.object({ employee: employeeRefSchema.nullable() }).strict();
export const leaveReportSchema = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional(), format: z.enum(['json', 'csv']).default('json') });
export const importLeaveSchema = z.object({ csv: z.string().max(200_000), dryRun: z.boolean().default(false) }).strict();

export const hrSettingsSchema = z.object({ leaveYearStart: z.number().int().min(1).max(12), calendarId: z.uuid().nullable(), switchOffLeavers: z.boolean(), retentionMonths: z.number().int().min(1).max(600).nullable(), attendanceSince: day.nullable(), selfCheckIn: z.boolean(), graceMinutes: z.number().int().min(0).max(240), fullDayMinutes: z.number().int().min(30).max(960), absencesUnpaid: z.boolean(), candidateMonths: z.number().int().min(1).max(120).nullable() }).partial().strict();
export const calendarSchema = z.object({ name: z.string().trim().min(2).max(80), days: z.array(z.number().int().min(0).max(6)).min(1).max(7) }).strict();
export const holidaySchema = z.object({ name: z.string().trim().min(2).max(120) }).strict();
export const daySchema = day;
