import { z } from 'zod';

const day = z.iso.date();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Write the time as HH:MM');
export const monthSchema = z.object({ month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/).optional() });
export const summaryQuerySchema = monthSchema.extend({ format: z.enum(['json', 'csv']).default('json') });
export const checkSchema = z.object({ action: z.enum(['in', 'out']) }).strict();
/** What someone says a day was; an out not after the in is the next morning's. */
export const askCorrectionSchema = z.object({ day, checkIn: time, checkOut: time, reason: z.string().trim().min(3).max(1000) }).strict();
export type AskCorrectionDto = z.infer<typeof askCorrectionSchema>;
export const decideCorrectionSchema = z.object({ decision: z.enum(['approve', 'decline']), note: z.string().trim().max(1000).default('') }).strict();
export type DecideCorrectionDto = z.infer<typeof decideCorrectionSchema>;
/** HR puts a day right; both empty clears it. */
export const setDaySchema = z.object({ checkIn: time.nullable(), checkOut: time.nullable() }).strict().refine((d) => d.checkIn || !d.checkOut, 'Enter when they came in');
export type SetDayDto = z.infer<typeof setDaySchema>;
export const importAttendanceSchema = z.object({ csv: z.string().max(900_000), dryRun: z.boolean().default(false) }).strict();
