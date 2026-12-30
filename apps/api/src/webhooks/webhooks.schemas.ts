import { z } from 'zod';
import { RULE_TABLES, WEBHOOK_EVENTS } from '../database/schema.js';

const address = z
  .string()
  .trim()
  .max(2000)
  .transform((value, ctx) => {
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
      ctx.addIssue({ code: 'custom', message: 'Give a web address without a name and password in it, such as https://hooks.example.com/flowdesk' });
      return z.NEVER;
    }
    url.hash = '';
    return url.href;
  });

export const webhookSchema = z
  .object({
    name: z.string().trim().min(2, 'Give the webhook a name').max(80),
    url: address,
    tables: z.array(z.enum(RULE_TABLES)).min(1, 'Choose at least one kind of record').max(RULE_TABLES.length),
    events: z.array(z.enum(WEBHOOK_EVENTS)).min(1, 'Choose new records, changes, or both').max(WEBHOOK_EVENTS.length),
    active: z.boolean().default(true),
  })
  .strict();
export type WebhookDto = z.infer<typeof webhookSchema>;
export const webhookSwitchSchema = z.object({ active: z.boolean() }).strict();
