import { z } from 'zod';
import { REPORT_EVERY, REPORT_MEASURES, REPORT_PERIODS, RULE_TABLES } from '../database/schema.js';

const column = z.string().regex(/^[a-z][a-z0-9_]{0,79}$/);
const definitionShape = z
  .object({
    table: z.enum(RULE_TABLES),
    conditions: z.string().max(4000).default(''),
    kind: z.enum(['list', 'summary']),
    columns: z.array(column).max(30).default([]),
    sort: z.object({ key: column, dir: z.enum(['asc', 'desc']) }).strict().nullable().default(null),
    groupBy: column.or(z.literal('')).default(''),
    period: z.enum(REPORT_PERIODS).default('month'),
    measure: z.enum(REPORT_MEASURES).default('count'),
    measureOf: column.or(z.literal('')).default(''),
  })
  .strict();
export const definitionSchema = definitionShape.superRefine((d, ctx) => {
  if (d.kind === 'list' && !d.columns.length) ctx.addIssue({ code: 'custom', path: ['columns'], message: 'Choose at least one column' });
  if (d.kind === 'summary' && !d.groupBy) ctx.addIssue({ code: 'custom', path: ['groupBy'], message: 'Choose what to group by' });
  if (d.kind === 'summary' && d.measure !== 'count' && !d.measureOf) ctx.addIssue({ code: 'custom', path: ['measureOf'], message: 'Choose the number to use' });
});

export const reportSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the report a name').max(120),
    definition: definitionSchema,
    shared: z.boolean().default(false),
    schedule: z
      .object({
        every: z.enum(REPORT_EVERY),
        weekday: z.number().int().min(1).max(7).default(1),
        day: z.number().int().min(1).max(28).default(1),
        hour: z.number().int().min(0).max(23),
        userIds: z.array(z.uuid()).min(1, 'Choose who gets the report').max(50),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();
export type ReportDto = z.infer<typeof reportSchema>;
