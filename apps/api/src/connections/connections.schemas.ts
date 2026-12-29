import { z } from 'zod';
import { password } from '../auth/auth.schemas.js';
import { PULL_KINDS, type PullKind } from '../database/schema.js';

/** How long a key may work, in hours: the more it opens, the shorter. */
export const LONGEST: Record<PullKind, number> = { config_sets: 720, test: 168, move: 24 };

export const createKeySchema = z
  .object({
    name: z.string().trim().min(2, 'Say who the key is for').max(200),
    kind: z.enum(PULL_KINDS),
    maskText: z.boolean().default(false),
    hours: z.number().int().min(1).max(720),
  })
  .strict()
  .refine((k) => k.hours <= LONGEST[k.kind], { path: ['hours'], message: 'That’s too long for a key that opens this much' });
export type CreateKeyDto = z.infer<typeof createKeySchema>;

/** Only the scheme, host and port count: a link copied from the other FlowDesk works too. */
const address = z
  .string()
  .trim()
  .max(500)
  .transform((value, ctx) => {
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
      ctx.addIssue({ code: 'custom', message: 'Give the address as you see it in the browser, such as https://desk.example.com' });
      return z.NEVER;
    }
    return url.origin;
  });
export const addConnectionSchema = z.object({ name: z.string().trim().min(2).max(200), url: address, key: z.string().trim().min(1).max(200) }).strict();
export type AddConnectionDto = z.infer<typeof addConnectionSchema>;

export const retrieveSchema = z.object({ trust: z.boolean().default(false) }).strict();
export const restoreSchema = z
  .object({
    name: z.string().trim().min(2, 'Name the new workspace').max(200),
    trust: z.boolean().default(false),
    admin: z.object({ name: z.string().trim().max(200).default(''), email: z.email(), password }).strict().optional(),
  })
  .strict();
export type RestoreDto = z.infer<typeof restoreSchema>;
export const refreshSchema = z
  .object({
    confirm: z.string().max(200),
    trust: z.boolean().default(false),
    keepAdmins: z.boolean().default(true),
    keepAgentKeys: z.boolean().default(true),
    keepBranding: z.boolean().default(true),
  })
  .strict();
export type RefreshDto = z.infer<typeof refreshSchema>;

/** What the other side says about its key. It comes from another server, so it's checked like any input. */
export const pullInfoSchema = z.object({
  instance: z.uuid(),
  workspace: z.string().max(200),
  kind: z.enum(PULL_KINDS),
  maskText: z.boolean(),
  expiresAt: z.iso.datetime(),
});
export type PullInfo = z.infer<typeof pullInfoSchema>;

export const pullableSetsSchema = z
  .array(z.object({ id: z.uuid(), name: z.string().max(200), description: z.string().max(2000), entries: z.number().int().min(0), completedAt: z.iso.datetime().nullable() }))
  .max(500);
export type PullableSet = z.infer<typeof pullableSetsSchema>[number];
