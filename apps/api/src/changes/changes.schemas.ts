import { z } from 'zod';
import { CHANGE_LEVELS, CHANGE_OUTCOMES, CHANGE_STATUSES, CHANGE_TYPES } from '../database/schema.js';

const custom = z.record(z.string().max(60), z.unknown());
const longText = z.string().trim().max(20_000);
const moment = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const services = z.array(z.string().trim().min(1).max(100)).max(30);
export const CHANGE_REF = /^CHG\d{7,}$/i;

const details = {
  title: z.string().trim().min(3).max(200),
  description: longText,
  risk: z.enum(CHANGE_LEVELS),
  impact: z.enum(CHANGE_LEVELS),
  implementationPlan: longText,
  backoutPlan: longText,
  testPlan: longText,
  services,
  plannedStart: moment.nullable(),
  plannedEnd: moment.nullable(),
  /** Needed when the window is inside a blackout. */
  overrideReason: z.string().trim().max(2000).nullable(),
  assignedGroupId: z.uuid().nullable(),
  assigneeId: z.uuid().nullable(),
  custom,
};

export const createChangeSchema = z
  .object({
    ...z.object(details).partial().shape,
    title: details.title,
    type: z.enum(CHANGE_TYPES).default('normal'),
    /** Standard changes: the approved template they follow. Its plans are used as they are. */
    templateId: z.uuid().optional(),
    /** Incidents, requests and problems it's for. */
    links: z
      .array(z.string().regex(/^(INC|REQ|PRB)\d{7,}$/i))
      .max(20)
      .default([]),
  })
  .strict();
export type CreateChangeDto = z.infer<typeof createChangeSchema>;

export const updateChangeSchema = z.object({ ...details, type: z.enum(['normal', 'emergency']) }).partial().strict();
export type UpdateChangeDto = z.infer<typeof updateChangeSchema>;

const list = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (v === undefined ? undefined : Array.isArray(v) ? v : typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(item).optional());

export const listChangesSchema = z.object({
  status: list(z.enum(CHANGE_STATUSES)),
  /** 'open': not closed or cancelled. */
  state: z.enum(['open', 'closed']).optional(),
  type: list(z.enum(CHANGE_TYPES)),
  group: z.union([z.literal('mine'), z.uuid()]).optional(),
  assignee: z.union([z.literal('me'), z.literal('none'), z.uuid()]).optional(),
  q: z.string().trim().max(200).optional(),
  filter: z.string().max(4000).optional(),
  sort: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListChangesQuery = z.infer<typeof listChangesSchema>;

export const changeRefSchema = z.union([z.uuid(), z.string().regex(CHANGE_REF)]);
/** A record a change is linked to, by number. */
export const linkedRefSchema = z.string().regex(/^(INC|REQ|PRB)\d{7,}$/i);
export const linkSchema = z.object({ record: linkedRefSchema }).strict();

export const changeTransitionSchema = z
  .object({
    to: z.enum(CHANGE_STATUSES),
    note: longText.optional(),
    /** Closing: how it went. */
    outcome: z.enum(CHANGE_OUTCOMES).optional(),
  })
  .strict();
export type ChangeTransitionDto = z.infer<typeof changeTransitionSchema>;

/** Up to about three months at a time. */
export const calendarSchema = z
  .object({ from: moment, to: moment })
  .refine((v) => v.from < v.to && v.to.getTime() - v.from.getTime() <= 100 * 86_400_000, 'Ask for up to 100 days');
export type CalendarQuery = z.infer<typeof calendarSchema>;

const name = z.string().trim().min(1).max(120);
export const templateSchema = z
  .object({
    name,
    description: longText.default(''),
    risk: z.enum(CHANGE_LEVELS).default('low'),
    impact: z.enum(CHANGE_LEVELS).default('low'),
    services: services.default([]),
    implementationPlan: longText.min(1, 'Say how the change is made'),
    backoutPlan: longText.min(1, 'Say how it is undone'),
    testPlan: longText.default(''),
    assignedGroupId: z.uuid().nullable().default(null),
    approved: z.boolean().default(false),
  })
  .strict();
export type TemplateDto = z.infer<typeof templateSchema>;

export const blackoutSchema = z
  .object({ name, reason: z.string().trim().max(2000).default(''), startsAt: moment, endsAt: moment })
  .strict()
  .refine((v) => v.startsAt < v.endsAt, { message: 'It must end after it starts', path: ['endsAt'] });
export type BlackoutDto = z.infer<typeof blackoutSchema>;

const needed = z.number().int().min(1).max(50).nullable();
export const changeSettingsSchema = z
  .object({ boardGroupId: z.uuid().nullable(), boardApprovals: needed, emergencyGroupId: z.uuid().nullable(), emergencyApprovals: needed })
  .partial()
  .strict();
export type ChangeSettingsDto = z.infer<typeof changeSettingsSchema>;
