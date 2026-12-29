import { z } from 'zod';
import { EMPLOYMENT_TYPES, OPENING_STATES, VERDICTS } from '../../database/schema.js';
import { employeeRefSchema } from '../hr.schemas.js';

const line = (max: number) => z.string().trim().max(max);
const opening = {
  title: line(200).min(2),
  departmentId: z.uuid().nullable(),
  location: line(200),
  type: z.enum(EMPLOYMENT_TYPES),
  description: line(10_000),
  positions: z.number().int().min(1).max(500),
  hiringManager: employeeRefSchema.nullable(),
};
export const openingSchema = z.object(opening).partial().extend({ title: opening.title }).strict();
export type OpeningDto = z.infer<typeof openingSchema>;
export const updateOpeningSchema = z.object({ ...opening, state: z.enum(OPENING_STATES) }).partial().strict();
export type UpdateOpeningDto = z.infer<typeof updateOpeningSchema>;

const person = { name: line(200).min(2), email: z.union([z.literal(''), z.email().max(254)]), phone: line(60), source: line(200) };
/** Arrives as a form with the CV. */
export const candidateSchema = z.object({ name: person.name, email: person.email.default(''), phone: person.phone.default(''), source: person.source.default('') });
export type CandidateDto = z.infer<typeof candidateSchema>;
export const updateCandidateSchema = z.object(person).partial().strict();
export type UpdateCandidateDto = z.infer<typeof updateCandidateSchema>;
/** Offers and hiring have their own steps. */
export const stageSchema = z.object({ stage: z.enum(['new', 'screening', 'interview', 'rejected', 'withdrawn']), note: line(4000).default('') }).strict();
export type StageDto = z.infer<typeof stageSchema>;
export const noteSchema = z.object({ text: line(4000).min(1) }).strict();

export const interviewSchema = z.object({ startsAt: z.iso.datetime({ offset: true }), minutes: z.number().int().min(10).max(600).default(60), place: line(500).default(''), interviewers: z.array(employeeRefSchema).min(1).max(10) }).strict();
export type InterviewDto = z.infer<typeof interviewSchema>;
export const feedbackSchema = z.object({ verdict: z.enum(VERDICTS), note: line(5000).min(3) }).strict();
export type FeedbackDto = z.infer<typeof feedbackSchema>;

export const offerSchema = z.object({ pay: line(200).min(1), startOn: z.iso.date(), terms: line(4000).default('') }).strict();
export type OfferDto = z.infer<typeof offerSchema>;
export const answerOfferSchema = z.object({ accepted: z.boolean() }).strict();
export const hireSchema = z.object({ joinedOn: z.iso.date(), manager: employeeRefSchema.nullable().optional() }).strict();
export type HireDto = z.infer<typeof hireSchema>;
