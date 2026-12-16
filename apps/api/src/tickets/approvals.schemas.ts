import { z } from 'zod';

export const decisionSchema = z
  .object({
    decision: z.enum(['approve', 'reject']),
    comment: z.string().trim().max(2000).optional(),
  })
  .refine((d) => d.decision === 'approve' || !!d.comment, {
    message: 'Give a reason for rejecting',
    path: ['comment'],
  });
export type DecisionDto = z.infer<typeof decisionSchema>;
