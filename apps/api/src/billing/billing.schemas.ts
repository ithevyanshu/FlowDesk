import { z } from 'zod';
import { PAYMENT_METHODS, SALES_DOCUMENT_STATUSES } from '../database/schema.js';
import { companyRefSchema, list, paging } from '../crm/crm.schemas.js';
import { dealRefSchema } from '../crm/deals.schemas.js';
import { GST_STATES, isGstin } from './gst.js';

export const QUOTE_NUMBER = /^QUO\d{7,}$/i;
export const INVOICE_NUMBER = /^[A-Z0-9]{1,5}-\d{4}-\d{5,}$/i;
/** By id or number. */
export const documentRefSchema = z.union([z.uuid(), z.string().regex(QUOTE_NUMBER), z.string().regex(INVOICE_NUMBER)]);

/** An exact number of at most `whole` digits and `decimals` decimals, kept as text so no step rounds it. */
const exact = (whole: number, decimals: number, problem: string) =>
  z.union([z.string(), z.number()]).transform((given, ctx) => {
    const text = String(given).trim() || '0';
    if (!new RegExp(`^\\d{1,${whole}}(\\.\\d{1,${decimals}})?$`).test(text)) {
      ctx.addIssue(problem);
      return '0';
    }
    return text.replace(/^0+(?=\d)/, '');
  });
const percent = exact(3, 2, 'Not a percentage, such as 18 or 2.5').refine((v) => Number(v) <= 100, 'A percentage is at most 100');
const money = exact(12, 2, 'Not an amount, such as 250000 or 1499.50').transform((v) => {
  const [whole, cents = ''] = v.split('.');
  return `${whole}.${cents.padEnd(2, '0')}`;
});

const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .refine((v) => !v || isGstin(v), 'That GSTIN isn’t right: check it for a typing mistake');
const email = z.union([z.literal(''), z.string().trim().max(320).pipe(z.email())]);

const lineSchema = z
  .object({
    description: z.string().trim().min(1, 'Describe every line').max(1000),
    code: z
      .string()
      .trim()
      .regex(/^(\d{4}|\d{6}|\d{8})?$/, 'An HSN or SAC code has 4, 6 or 8 digits')
      .default(''),
    quantity: exact(9, 3, 'Not a quantity, such as 2 or 1.5').refine((v) => Number(v) > 0, 'A quantity must be more than 0'),
    unit: z.string().trim().max(20).default(''),
    price: money,
    discount: percent.default('0'),
    taxRate: percent.default('0'),
  })
  .strict();

const customer = z
  .object({
    name: z.string().trim().min(2).max(200),
    address: z.string().trim().max(1000),
    gstin,
    state: z.string().refine((v) => !v || v in GST_STATES, 'Not a state'),
    attention: z.string().trim().max(200),
    email,
  })
  .strict();

export const createDocumentSchema = z
  .object({
    title: z.string().trim().min(2).max(200),
    company: companyRefSchema.optional(),
    contactId: z.uuid().nullable().optional(),
    /** Its company and contact are used when none are given. */
    deal: dealRefSchema.nullable().optional(),
  })
  .strict()
  .refine((d) => d.company || d.deal, { message: 'Choose a company', path: ['company'] });
export type CreateDocumentDto = z.infer<typeof createDocumentSchema>;

export const updateDocumentSchema = z
  .object({
    title: z.string().trim().min(2).max(200),
    customer,
    lines: z.array(lineSchema).max(100),
    dueOn: z.iso.date().nullable(),
    terms: z.string().trim().max(5000),
  })
  .partial()
  .strict();
export type UpdateDocumentDto = z.infer<typeof updateDocumentSchema>;

export const quoteStatusSchema = z.object({ status: z.enum(['draft', 'sent', 'accepted', 'declined']) }).strict();
export const cancelSchema = z.object({ reason: z.string().trim().min(3, 'Say why it’s cancelled').max(1000) }).strict();
export const sendSchema = z.object({ to: z.string().trim().max(320).pipe(z.email()), message: z.string().trim().max(5000).default('') }).strict();
export type SendDto = z.infer<typeof sendSchema>;
export const paymentSchema = z
  .object({ amount: money.refine((v) => Number(v) > 0, 'An amount must be more than 0'), paidOn: z.iso.date(), method: z.enum(PAYMENT_METHODS), reference: z.string().trim().max(200).default('') })
  .strict();
export type PaymentDto = z.infer<typeof paymentSchema>;

export const listDocumentsSchema = z.object({
  status: list(z.enum(SALES_DOCUMENT_STATUSES)),
  /** Past the day it's open until, or due by. */
  late: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  owner: z.union([z.literal('me'), z.uuid()]).optional(),
  company: companyRefSchema.optional(),
  deal: dealRefSchema.optional(),
  ...paging,
});
export type ListDocumentsQuery = z.infer<typeof listDocumentsSchema>;

export const billingSettingsSchema = z
  .object({
    name: z.string().trim().max(200),
    address: z.string().trim().max(1000),
    gstin,
    email,
    phone: z.string().trim().max(60),
    bank: z.string().trim().max(1000),
    quoteTerms: z.string().trim().max(5000),
    invoiceTerms: z.string().trim().max(5000),
    validDays: z.int().min(1).max(365),
    dueDays: z.int().min(0).max(365),
    /** GST allows 16 characters in an invoice number: 5, then -2627-00001. */
    prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,5}$/, 'Use 1 to 5 letters or digits'),
  })
  .partial()
  .strict();
export type BillingSettingsDto = z.infer<typeof billingSettingsSchema>;
