import { z } from 'zod';
import { SLA_FLAGS } from '../sla/sla-flags.js';
import { companyRefSchema } from '../crm/crm.schemas.js';
import { PRIORITIES, TICKET_STATUSES, TICKET_TYPES } from '../database/schema.js';

/** As many as a catalog item can have questions, and room for a long answer to each. */
export const MAX_ANSWERS = 20;
export const MAX_ANSWER_LENGTH = 5000;
const answer = z.union([z.string().max(MAX_ANSWER_LENGTH, `An answer can be at most ${MAX_ANSWER_LENGTH} characters`), z.number(), z.boolean(), z.null()]);

export const createTicketSchema = z
  .object({
    type: z.enum(TICKET_TYPES),
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(20_000).default(''),
    /** Defaults to the catalog item's priority, else P3. */
    priority: z.enum(PRIORITIES).optional(),
    categoryId: z.uuid().optional(),
    catalogItemId: z.uuid().optional(),
    formData: z
      .record(z.string().max(60), answer)
      .refine((a) => Object.keys(a).length <= MAX_ANSWERS, `A request can hold at most ${MAX_ANSWERS} answers`)
      .optional(),
    /** Staff only: raise the ticket for another user. */
    requesterId: z.uuid().optional(),
    /** Staff only, with the CRM on: the customer it's for. Left out, it's worked out from the requester; null means none. */
    company: companyRefSchema.nullable().optional(),
    contactId: z.uuid().nullable().optional(),
    /** Values for the columns admins added, by key. */
    custom: z.record(z.string().max(60), z.unknown()).optional(),
  })
  .refine((t) => t.type === 'service_request' || !t.catalogItemId, {
    message: 'Only service requests use a catalog item',
    path: ['catalogItemId'],
  });
export type CreateTicketDto = z.infer<typeof createTicketSchema>;

/** Query strings arrive as strings; repeated keys (?status=a&status=b) arrive as arrays. */
const list = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (v === undefined ? undefined : Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : v), z.array(item).optional());

export const listTicketsSchema = z.object({
  status: list(z.enum(TICKET_STATUSES)),
  type: z.enum(TICKET_TYPES).optional(),
  priority: list(z.enum(PRIORITIES)),
  /** Number or title contains this text. */
  q: z.string().trim().max(200).optional(),
  /** 'me' filters to the caller, 'involved' adds the tickets that affect them; staff may pass a user id. */
  requester: z.union([z.literal('me'), z.literal('involved'), z.uuid()]).optional(),
  /** 'none' lists unassigned tickets. */
  assignee: z.union([z.literal('me'), z.literal('none'), z.uuid()]).optional(),
  /** 'mine' lists tickets of every group the caller belongs to. */
  group: z.union([z.literal('mine'), z.uuid()]).optional(),
  /** One customer's, or one of their people's. */
  company: companyRefSchema.optional(),
  contact: z.uuid().optional(),
  /** Created on or after this instant (ISO date or date-time). */
  from: z.coerce.date().optional(),
  /** Created before this instant. */
  to: z.coerce.date().optional(),
  /** Open tickets with a running clock past its warning (at_risk) or its target (breached). */
  sla: z.enum(SLA_FLAGS).optional(),
  /** A condition filter, as an encoded query (priority=P1^ORpriority=P2^status=new): see conditions.ts. */
  filter: z.string().max(4000).optional(),
  /** The column to sort by (TICKET_SORTS, or an added column's u_ key); newest first without one. */
  sort: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListTicketsQuery = z.infer<typeof listTicketsSchema>;

/** A ticket's id or its number (INC0001001). */
export const ticketRefSchema = z.union([z.uuid(), z.string().regex(/^(INC|REQ)\d{7,}$/i)]);

export const transitionSchema = z.object({
  to: z.enum(TICKET_STATUSES),
  /** Reason (On hold), resolution note (Resolved) or comment (reopen). */
  note: z.string().max(20_000).optional(),
});
export type TransitionDto = z.infer<typeof transitionSchema>;

/** Why the requester calls it off, if they care to say. */
export const cancelSchema = z.object({ reason: z.string().trim().max(2000).optional() }).strict();
export type CancelDto = z.infer<typeof cancelSchema>;

export const updateTicketSchema = z
  .object({
    priority: z.enum(PRIORITIES),
    categoryId: z.uuid(),
    assignedGroupId: z.uuid(),
    /** null unassigns the person; the group stays. */
    assigneeId: z.uuid().nullable(),
    /** The customer it's for; null for none. A new contact brings their company along. */
    company: companyRefSchema.nullable(),
    contactId: z.uuid().nullable(),
    custom: z.record(z.string().max(60), z.unknown()),
  })
  .partial()
  .strict();
export type UpdateTicketDto = z.infer<typeof updateTicketSchema>;

/** The other ticket of a parent-child link: its number or id. */
export const linkSchema = z.object({ ticket: ticketRefSchema }).strict();
export type LinkDto = z.infer<typeof linkSchema>;

export const mergeSchema = z.object({ into: ticketRefSchema }).strict();
export type MergeDto = z.infer<typeof mergeSchema>;
export const affectedSchema = z.object({ userId: z.uuid() }).strict();
export type AffectedDto = z.infer<typeof affectedSchema>;
