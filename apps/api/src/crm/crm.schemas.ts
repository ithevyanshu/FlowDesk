import { z } from 'zod';
import { COMPANY_STATUSES } from '../database/schema.js';
import { normalizeEmail } from '../users/normalize-email.js';
import { cleanDomain, isPublicDomain } from './domains.js';

export const COMPANY_NUMBER = /^ACC\d{7,}$/i;
/** By id or number. */
export const companyRefSchema = z.union([z.uuid(), z.string().regex(COMPANY_NUMBER, 'Choose a company from the list')]);

const MAX_DOMAINS = 20;
const domain = z.string().transform((text, ctx) => {
  const clean = cleanDomain(text);
  if (!clean) ctx.addIssue(`“${text.slice(0, 80)}” isn’t a domain, such as acme.com`);
  else if (isPublicDomain(clean)) ctx.addIssue(`Anyone can have an address at ${clean}, so it can’t stand for one company`);
  return clean ?? '';
});
const domains = z
  .array(domain)
  .max(MAX_DOMAINS)
  .transform((all) => [...new Set(all)]);

/** Shown as a link, so only web addresses: "acme.com" becomes https://acme.com. */
const website = z
  .string()
  .trim()
  .max(300)
  .transform((text, ctx) => {
    if (!text) return '';
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
    if (URL.canParse(url) && /^https?:$/.test(new URL(url).protocol) && new URL(url).hostname.includes('.')) return url;
    ctx.addIssue('Not a web address, such as https://acme.com');
    return '';
  });
export const custom = z.record(z.string().max(60), z.unknown());

const company = {
  name: z.string().trim().min(2).max(200),
  status: z.enum(COMPANY_STATUSES),
  website,
  domains,
  industry: z.string().trim().max(120),
  address: z.string().trim().max(1000),
  description: z.string().trim().max(20_000),
  ownerId: z.uuid().nullable(),
  parent: companyRefSchema.nullable(),
  custom,
};
export const createCompanySchema = z.object(company).partial().extend({ name: company.name }).strict();
export type CreateCompanyDto = z.infer<typeof createCompanySchema>;
export const updateCompanySchema = z.object(company).partial().strict();
export type UpdateCompanyDto = z.infer<typeof updateCompanySchema>;

const contact = {
  name: z.string().trim().min(2).max(200),
  /** Empty or null: no address. */
  email: z
    .union([z.literal(''), z.string().trim().max(320).pipe(z.email())])
    .nullable()
    .transform((v) => (v ? normalizeEmail(v) : null)),
  phone: z.string().trim().max(60),
  jobTitle: z.string().trim().max(200),
  company: companyRefSchema.nullable(),
  /** Their account in this workspace. */
  userId: z.uuid().nullable(),
  noEmail: z.boolean(),
  noPhone: z.boolean(),
  active: z.boolean(),
  notes: z.string().trim().max(20_000),
  custom,
};
export const createContactSchema = z.object(contact).partial().extend({ name: contact.name }).strict();
export type CreateContactDto = z.infer<typeof createContactSchema>;
export const updateContactSchema = z.object(contact).partial().strict();
export type UpdateContactDto = z.infer<typeof updateContactSchema>;

/** Portal access: whether they see their whole company's tickets, or only their own. */
export const portalAccessSchema = z.object({ companyTickets: z.boolean().default(false) }).strict();
export type PortalAccessDto = z.infer<typeof portalAccessSchema>;

export const list = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (v === undefined ? undefined : Array.isArray(v) ? v : typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(item).optional());
export const paging = {
  q: z.string().trim().max(200).optional(),
  filter: z.string().max(4000).optional(),
  sort: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/)
    .optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
};

export const listCompaniesSchema = z.object({
  status: list(z.enum(COMPANY_STATUSES)),
  owner: z.union([z.literal('me'), z.literal('none'), z.uuid()]).optional(),
  ...paging,
});
export type ListCompaniesQuery = z.infer<typeof listCompaniesSchema>;

export const listContactsSchema = z.object({
  company: z.union([z.literal('none'), companyRefSchema]).optional(),
  active: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  ...paging,
});
export type ListContactsQuery = z.infer<typeof listContactsSchema>;

/** What a form is about to save, to look for records already like it. */
export const similarCompaniesSchema = z.object({
  name: z.string().trim().max(200).default(''),
  /** Separated by commas; anything that isn't a domain is passed over. */
  domains: z.string().max(5000).default(''),
  not: z.uuid().optional(),
});
export type SimilarCompaniesQuery = z.infer<typeof similarCompaniesSchema>;
export const similarContactsSchema = z.object({ email: z.string().trim().max(320), not: z.uuid().optional() });
export type SimilarContactsQuery = z.infer<typeof similarContactsSchema>;
