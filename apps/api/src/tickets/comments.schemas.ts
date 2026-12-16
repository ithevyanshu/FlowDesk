import { z } from 'zod';

/** Multipart fields arrive as strings: accept "true"/"false" as well as booleans. */
const flag = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);

export const createCommentSchema = z.object({
  body: z.string().trim().max(10_000).default(''),
  /** A work note: visible to agents, managers and admins only. */
  internal: flag.default(false),
});
export type CreateCommentDto = z.infer<typeof createCommentSchema>;

export const attachmentParamsSchema = z.uuid();
