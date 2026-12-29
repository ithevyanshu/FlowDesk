import { z } from 'zod';
import { GOAL_STATES } from '../../database/schema.js';

const text = (max: number) => z.string().trim().max(max);
export const goalSchema = z.object({ title: text(200).min(2), detail: text(4000).default(''), dueOn: z.iso.date().nullable().default(null) }).strict();
export type GoalDto = z.infer<typeof goalSchema>;
export const updateGoalSchema = z.object({ title: text(200).min(2), detail: text(4000), dueOn: z.iso.date().nullable(), progress: z.number().int().min(0).max(100), state: z.enum(GOAL_STATES) }).partial().strict();
export type UpdateGoalDto = z.infer<typeof updateGoalSchema>;

const questions = z.array(text(300).min(3)).min(1).max(12);
export const cycleSchema = z
  .object({ name: text(100).min(2), fromDay: z.iso.date(), toDay: z.iso.date(), selfDue: z.iso.date(), managerDue: z.iso.date(), selfQuestions: questions, managerQuestions: questions, ratings: z.array(text(60).min(1)).max(7).refine((r) => r.length !== 1, 'Use at least two ratings, or none') })
  .strict()
  .refine((c) => c.fromDay <= c.toDay, { message: 'The last day is before the first', path: ['toDay'] })
  .refine((c) => c.selfDue <= c.managerDue, { message: 'Managers write after people have written theirs', path: ['managerDue'] });
export type CycleDto = z.infer<typeof cycleSchema>;

const answers = z.array(text(5000)).max(12);
/** `done`: finished, not a draft. */
export const selfReviewSchema = z.object({ answers, done: z.boolean() }).strict();
export type SelfReviewDto = z.infer<typeof selfReviewSchema>;
export const managerReviewSchema = z.object({ answers, rating: text(60).nullable().default(null), done: z.boolean() }).strict();
export type ManagerReviewDto = z.infer<typeof managerReviewSchema>;
export const readReviewSchema = z.object({ reply: text(3000).default('') }).strict();
