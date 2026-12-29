import { z } from 'zod';
import { companyRefSchema } from '../crm/crm.schemas.js';

export const MAX_MINUTES = 24 * 60;
const DAY = 86_400_000;

/** A calendar day as YYYY-MM-DD. */
const day = z.iso.date();
/** Work done: not in the future (wherever on Earth it is already tomorrow), and not a year ago. */
const workDate = day
  .refine((d) => Date.parse(d) <= Date.now() + 14 * 3_600_000, 'The date can’t be in the future')
  .refine((d) => Date.parse(d) >= Date.now() - 366 * DAY, 'The date is over a year ago');
const details = {
  minutes: z.number().int().min(1).max(MAX_MINUTES),
  workDate,
  note: z.string().trim().max(1000),
  billable: z.boolean(),
};

export const logTimeSchema = z.object(details).partial().extend({ minutes: details.minutes }).strict();
export type LogTimeDto = z.infer<typeof logTimeSchema>;
export const updateTimeSchema = z.object(details).partial().strict();
export type UpdateTimeDto = z.infer<typeof updateTimeSchema>;

/** The ticket or subtask time goes on. */
export const timeRecordSchema = z.string().regex(/^(INC|REQ|TASK)\d{7,}$/i);
export const startTimerSchema = z.object({ record: timeRecordSchema }).strict();
/** Without minutes, what the timer measured. */
export const stopTimerSchema = z.object(details).partial().strict();

export const TIME_REPORTS = ['group', 'agent', 'category', 'ticket', 'company'] as const;
export type TimeReport = (typeof TIME_REPORTS)[number];
/** Days are included at both ends. */
export const timeRangeSchema = z
  .object({
    from: day.optional(),
    to: day.optional(),
    /** Only time on this customer's tickets. */
    company: companyRefSchema.optional(),
    by: z.enum([...TIME_REPORTS, 'entry']).default('entry'),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: '`from` must not be after `to`', path: ['from'] });
export type TimeRange = z.infer<typeof timeRangeSchema>;
