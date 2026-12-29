import { z } from 'zod';
import { KB_STATUSES, VISIBILITIES } from '../database/schema.js';

const article = z.object({
  title: z.string().trim().min(5).max(150),
  /** A small Markdown subset: headings, lists, bold, code and links. */
  body: z.string().trim().min(20).max(50_000),
  categoryId: z.uuid().nullable().optional(),
  status: z.enum(KB_STATUSES).optional(),
  /** Internal unless it says customers may read it too. */
  visibility: z.enum(VISIBILITIES).optional(),
  /** Values for the columns admins added, by key. */
  custom: z.record(z.string().max(60), z.unknown()).optional(),
});

export const createArticleSchema = article;
export const updateArticleSchema = article.partial();
export type CreateArticleDto = z.infer<typeof createArticleSchema>;
export type UpdateArticleDto = z.infer<typeof updateArticleSchema>;

export const listArticlesSchema = z.object({
  q: z.string().trim().max(200).optional(),
  categoryId: z.uuid().optional(),
  /** Staff only; requesters always get published articles. */
  status: z.enum(KB_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListArticlesQuery = z.infer<typeof listArticlesSchema>;

export const slugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120);
