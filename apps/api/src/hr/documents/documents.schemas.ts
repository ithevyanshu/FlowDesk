import { z } from 'zod';
import { HR_DOCUMENT_KINDS } from '../../database/schema.js';

export const documentSchema = z.object({
  kind: z.enum(HR_DOCUMENT_KINDS),
  name: z.string().trim().min(2).max(200),
  /** Form fields arrive as text. */
  shared: z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]).default(false),
  expiresOn: z
    .union([z.iso.date(), z.literal('')])
    .nullish()
    .transform((v) => v || null),
});
export type DocumentDto = z.infer<typeof documentSchema>;
export const updateDocumentSchema = z.object({ name: z.string().trim().min(2).max(200), shared: z.boolean(), expiresOn: z.iso.date().nullable() }).partial().strict();
export type UpdateDocumentDto = z.infer<typeof updateDocumentSchema>;
