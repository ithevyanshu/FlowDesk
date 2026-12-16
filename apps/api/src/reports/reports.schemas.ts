import { z } from 'zod';

export const summaryQuerySchema = z
  .object({
    /** Tickets opened from this moment; leave out for all time. */
    from: z.coerce.date().optional(),
    /** ...and before this one; leave out for now. */
    to: z.coerce.date().optional(),
  })
  .refine((q) => !q.from || !q.to || q.from < q.to, { message: '`from` must be before `to`', path: ['from'] });
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;
