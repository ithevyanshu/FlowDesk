import { z } from 'zod';
import { SERVICE_STATUSES, VISIBILITIES } from '../database/schema.js';

export const serviceSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).default(''),
    /** Where it stands in the list, smallest first. */
    position: z.number().int().min(0).max(9999).default(0),
    active: z.boolean().default(true),
    /** Whether customers see it on their status page. Left as it is, or internal for a new one. */
    visibility: z.enum(VISIBILITIES).optional(),
  })
  .strict();
export type ServiceDto = z.infer<typeof serviceSchema>;

const impact = z.object({ serviceId: z.uuid(), status: z.enum(SERVICE_STATUSES) }).strict();
const message = z.string().trim().min(1).max(5000);
const incident = z.string().regex(/^INC\d{7,}$/i, 'Use an incident number, such as INC0001001');
const distinct = (list: { serviceId: string }[]) => new Set(list.map((i) => i.serviceId)).size === list.length;

export const createNoticeSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    message,
    startedAt: z.coerce
      .date()
      .refine((d) => d.getTime() <= Date.now() + 60_000, 'The start can’t be in the future. Plan work ahead as a change')
      .refine((d) => d.getTime() >= Date.now() - 30 * 86_400_000, 'The start is over 30 days ago')
      .optional(),
    services: z
      .array(impact)
      .min(1)
      .max(50)
      .refine(distinct, 'Name each service once')
      .refine((list) => list.some((i) => i.status !== 'operational'), 'Say how at least one service is affected'),
    incident: incident.optional(),
    /** Customers get a notice only when it says so, with those of its services they may see. */
    visibility: z.enum(VISIBILITIES).default('internal'),
  })
  .strict();
export type CreateNoticeDto = z.infer<typeof createNoticeSchema>;

export const updateNoticeSchema = z
  .object({ title: z.string().trim().min(3).max(200), incident: incident.nullable(), visibility: z.enum(VISIBILITIES) })
  .partial()
  .strict();
export type UpdateNoticeDto = z.infer<typeof updateNoticeSchema>;

export const noticeUpdateSchema = z
  .object({
    message,
    /** How services are now, for those it names; others stay as they were. */
    services: z.array(impact).max(50).refine(distinct, 'Name each service once').default([]),
    resolve: z.boolean().default(false),
  })
  .strict();
export type NoticeUpdateDto = z.infer<typeof noticeUpdateSchema>;

export const listNoticesSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
});
export type ListNoticesQuery = z.infer<typeof listNoticesSchema>;
