import { z } from 'zod';
import { companyRefSchema } from '../crm/crm.schemas.js';
import { PRIORITIES, TICKET_TYPES } from '../database/schema.js';
import { SLA_STATES } from './sla.service.js';

/** The customers it's for; none means every ticket no such definition covers. */
const companies = z.array(companyRefSchema).max(200);
const minutes = z.number().int().min(1).max(60 * 24 * 365);

export const slaDefinitionSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000).optional(),
    /** Null: both incidents and service requests. A definition for one type wins over one for both. */
    ticketType: z.enum(TICKET_TYPES).nullable(),
    priority: z.enum(PRIORITIES),
    responseMinutes: minutes,
    resolutionMinutes: minutes,
    /** Null: 24x7 wall-clock time. */
    calendarId: z.uuid().nullable(),
    warnAtPercent: z.number().int().min(1).max(99),
    active: z.boolean().optional(),
    companies: companies.optional(),
    /** Values for the columns admins added, by key. */
    custom: z.record(z.string().max(60), z.unknown()).optional(),
  })
  .strict()
  .refine((d) => d.resolutionMinutes >= d.responseMinutes, { message: 'Resolution can’t be due before the first response', path: ['resolutionMinutes'] });
export type SlaDefinitionDto = z.infer<typeof slaDefinitionSchema>;

export const updateSlaDefinitionSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000),
    ticketType: z.enum(TICKET_TYPES).nullable(),
    priority: z.enum(PRIORITIES),
    responseMinutes: minutes,
    resolutionMinutes: minutes,
    calendarId: z.uuid().nullable(),
    warnAtPercent: z.number().int().min(1).max(99),
    active: z.boolean(),
    companies,
    custom: z.record(z.string().max(60), z.unknown()),
  })
  .partial()
  .strict();
export type UpdateSlaDefinitionDto = z.infer<typeof updateSlaDefinitionSchema>;

const list = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(item)).optional();

export const listTicketSlasSchema = z.object({
  state: list(z.enum(SLA_STATES)),
  kind: z.enum(['response', 'resolution']).optional(),
  type: z.enum(TICKET_TYPES).optional(),
  definition: z.uuid().optional(),
  ticket: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListTicketSlasQuery = z.infer<typeof listTicketSlasSchema>;

export const slaIdSchema = z.uuid();
