import { z } from 'zod';
import { PRIORITIES, PROBLEM_STATUSES } from '../database/schema.js';

const custom = z.record(z.string().max(60), z.unknown());
const incidentRef = z.union([z.uuid(), z.string().regex(/^INC\d{7,}$/i)]);

export const createProblemSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(20_000).default(''),
    priority: z.enum(PRIORITIES).default('P3'),
    assignedGroupId: z.uuid().nullable().optional(),
    assigneeId: z.uuid().nullable().optional(),
    /** Incidents to link to it from the start. */
    incidents: z.array(incidentRef).max(50).default([]),
    custom: custom.optional(),
  })
  .strict();
export type CreateProblemDto = z.infer<typeof createProblemSchema>;

export const updateProblemSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(20_000),
    priority: z.enum(PRIORITIES),
    assignedGroupId: z.uuid().nullable(),
    assigneeId: z.uuid().nullable(),
    rootCause: z.string().trim().max(20_000),
    workaround: z.string().trim().max(20_000),
    custom,
  })
  .partial()
  .strict();
export type UpdateProblemDto = z.infer<typeof updateProblemSchema>;

const list = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (v === undefined ? undefined : Array.isArray(v) ? v : typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(item).optional());

export const listProblemsSchema = z.object({
  status: list(z.enum(PROBLEM_STATUSES)),
  /** 'open': new, investigating and known errors. */
  state: z.enum(['open', 'closed']).optional(),
  priority: list(z.enum(PRIORITIES)),
  group: z.union([z.literal('mine'), z.uuid()]).optional(),
  assignee: z.union([z.literal('me'), z.literal('none'), z.uuid()]).optional(),
  q: z.string().trim().max(200).optional(),
  /** A condition filter, as an encoded query: see conditions.ts. */
  filter: z.string().max(4000).optional(),
  sort: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListProblemsQuery = z.infer<typeof listProblemsSchema>;

export const problemRefSchema = z.union([z.uuid(), z.string().regex(/^PRB\d{7,}$/i)]);

export const problemTransitionSchema = z
  .object({
    to: z.enum(PROBLEM_STATUSES),
    /** The workaround, the resolution or the reason, as the change asks. */
    note: z.string().max(20_000).optional(),
    /** Resolving: also resolve its open incidents, with the same note. */
    resolveIncidents: z.boolean().default(false),
  })
  .strict();
export type ProblemTransitionDto = z.infer<typeof problemTransitionSchema>;

export const linkIncidentSchema = z.object({ incident: incidentRef }).strict();
export const setProblemSchema = z.object({ problem: problemRefSchema.nullable() }).strict();
