import { z } from 'zod';
import { DEAL_STAGE_KINDS } from '../database/schema.js';
import { companyRefSchema, custom, list, paging } from './crm.schemas.js';

export const DEAL_NUMBER = /^OPP\d{7,}$/i;
/** By id or number. */
export const dealRefSchema = z.union([z.uuid(), z.string().regex(DEAL_NUMBER, 'Not a deal number')]);

/** An exact amount, kept as text so no step rounds it: "5000" becomes "5000.00". Empty or null: not known yet. */
const amount = z.union([z.string(), z.number(), z.null()]).transform((given, ctx) => {
  const text = String(given ?? '').trim();
  if (!text) return null;
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(text)) {
    ctx.addIssue('Not an amount, such as 250000 or 1499.50');
    return null;
  }
  const [whole, cents = ''] = text.split('.');
  return `${whole.replace(/^0+(?=\d)/, '')}.${cents.padEnd(2, '0')}`;
});

const deal = {
  title: z.string().trim().min(2).max(200),
  company: companyRefSchema,
  contactId: z.uuid().nullable(),
  stageId: z.uuid(),
  value: amount,
  expectedClose: z.iso.date().nullable(),
  ownerId: z.uuid().nullable(),
  lostReason: z.string().trim().max(2000),
  description: z.string().trim().max(20_000),
  custom,
};
export const createDealSchema = z.object(deal).partial().extend({ title: deal.title, company: deal.company }).strict();
export type CreateDealDto = z.infer<typeof createDealSchema>;
export const updateDealSchema = z.object(deal).partial().strict();
export type UpdateDealDto = z.infer<typeof updateDealSchema>;

const filters = {
  /** Deals still open, won or lost, whatever their stages are called. */
  kind: list(z.enum(DEAL_STAGE_KINDS)),
  stage: list(z.uuid()),
  owner: z.union([z.literal('me'), z.literal('none'), z.uuid()]).optional(),
  company: companyRefSchema.optional(),
  contact: z.uuid().optional(),
  /** Expected to close before this day. */
  closeBefore: z.iso.date().optional(),
  /** Open, and nothing done or changed for two weeks (QUIET_DAYS). */
  quiet: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
};
export const listDealsSchema = z.object({ ...filters, ...paging });
export type ListDealsQuery = z.infer<typeof listDealsSchema>;
export const dealSummarySchema = z.object({ ...filters, q: paging.q, filter: paging.filter });
export type DealSummaryQuery = z.infer<typeof dealSummarySchema>;

const stage = {
  name: z.string().trim().min(2).max(60),
  /** In percent. Won is always 100 and lost 0, whatever is sent. */
  probability: z.int().min(0).max(100),
};
export const createStageSchema = z.object({ ...stage, kind: z.enum(DEAL_STAGE_KINDS).default('open') }).strict();
export type CreateStageDto = z.infer<typeof createStageSchema>;
export const updateStageSchema = z.object(stage).partial().strict();
export type UpdateStageDto = z.infer<typeof updateStageSchema>;
export const stageOrderSchema = z.object({ ids: z.array(z.uuid()).min(1).max(100) }).strict();
export type StageOrderDto = z.infer<typeof stageOrderSchema>;
export const stageIdSchema = z.uuid();
