import { z } from 'zod';
import { employeeRefSchema } from '../hr.schemas.js';

const amount = z.number().min(0).max(100_000_000).multipleOf(0.01);
const percent = z.number().min(0).max(100);
const name = z.string().trim().min(2).max(60);
const rounding = z.enum(['nearest', 'up', 'none']);
export const payMonthSchema = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, 'Write the month as 2026-12');

export const componentSchema = z.object({ name, kind: z.enum(['earning', 'deduction']), prorated: z.boolean(), taxable: z.boolean(), countsForPf: z.boolean(), countsForEsi: z.boolean(), active: z.boolean().default(true) }).strict();
export type ComponentDto = z.infer<typeof componentSchema>;

const increasing = (slabs: { from: number }[]) => slabs.every((s, i) => i === 0 || s.from > slabs[i - 1].from);
const order = 'Put the slabs in order, each from a higher amount';
export const rateDataSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pf'), employeePercent: percent, employerPercent: percent, pensionPercent: percent, wageCeiling: amount.nullable(), capped: z.boolean(), rounding }).strict(),
  z.object({ kind: z.literal('esi'), employeePercent: percent, employerPercent: percent, wageLimit: amount.nullable(), rounding }).strict(),
  z
    .object({ kind: z.literal('professional_tax'), slabs: z.array(z.object({ from: amount, amount, specialAmount: amount.nullable().default(null) }).strict()).min(1).max(20).refine(increasing, order), specialMonth: z.number().int().min(1).max(12).nullable().default(null) })
    .strict(),
  z
    .object({ kind: z.literal('income_tax'), standardDeduction: amount, slabs: z.array(z.object({ from: amount, percent }).strict()).min(1).max(20).refine(increasing, order), rebateUpTo: amount.nullable(), marginalRelief: z.boolean(), cessPercent: percent, surchargeOver: amount.nullable() })
    .strict(),
]);
/** PF and ESI have one rate at a time; professional tax and income tax have one for each name. */
export const rateSchema = z
  .object({ startsOn: z.iso.date(), name: z.string().trim().max(60).default(''), data: rateDataSchema })
  .strict()
  .refine((r) => r.data.kind === 'pf' || r.data.kind === 'esi' || r.name.length >= 2, { message: 'Give it a name, such as the state or the regime', path: ['name'] })
  .transform((r) => (r.data.kind === 'pf' || r.data.kind === 'esi' ? { ...r, name: '' } : r));
export type RateDto = z.infer<typeof rateSchema>;

export const salarySchema = z
  .object({
    /** Pay changes on the first of a month; a joiner's first month is shortened by their days. */
    startsOn: z.iso.date().refine((d) => d.endsWith('-01'), 'Pay changes on the first of a month'),
    amounts: z.record(z.uuid(), amount),
    pf: z.boolean(),
    esi: z.boolean(),
    professionalTax: z.string().trim().max(60),
    taxRegime: z.string().trim().max(60),
    yearlyDeductions: amount,
    earlierIncome: amount,
    earlierTax: amount,
    monthlyTax: amount.nullable(),
  })
  .strict();
export type SalaryDto = z.infer<typeof salarySchema>;

export const createRunSchema = z.object({ month: payMonthSchema }).strict();
export const extraSchema = z.object({ employee: employeeRefSchema, name, kind: z.enum(['earning', 'deduction']), amount: amount.refine((n) => n > 0, 'Enter an amount'), taxable: z.boolean().default(true) }).strict();
export type ExtraDto = z.infer<typeof extraSchema>;
export const PAY_REPORTS = ['register', 'pf', 'esi', 'professional-tax', 'income-tax', 'bank'] as const;
export const payReportSchema = z.enum(PAY_REPORTS);
