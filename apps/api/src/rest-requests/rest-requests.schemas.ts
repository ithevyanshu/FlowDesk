import { z } from 'zod';
import { HTTP_METHODS, REST_AUTHS, REST_BODIES } from '../database/schema.js';
import { headerProblem, wordsIn } from './build.js';

const address = z
  .string()
  .trim()
  .max(2000)
  .transform((value, ctx) => {
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search) {
      ctx.addIssue({ code: 'custom', message: 'Give a web address without a password or a “?” in it, such as https://api.example.com/v2' });
      return z.NEVER;
    }
    url.hash = '';
    return url.href;
  });
const pairs = (most: number) => z.array(z.object({ name: z.string().trim().min(1, 'Each row needs a name').max(200), value: z.string().max(4000) }).strict()).max(most).default([]);
const headers = pairs(20).superRefine((list, ctx) => {
  for (const h of list) {
    const problem = headerProblem(h);
    if (problem) return ctx.addIssue({ code: 'custom', message: problem });
  }
});
const name = z.string().trim().min(2, 'Give it a name').max(80);

export const restRequestSchema = z
  .object({
    name,
    description: z.string().trim().max(1000).default(''),
    url: address,
    auth: z.enum(REST_AUTHS).default('none'),
    authName: z.string().trim().max(200).default(''),
    /** Left out to keep the one there is. */
    secret: z.string().min(1).max(8000).optional(),
    headers,
  })
  .strict()
  .superRefine((r, ctx) => {
    const say = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (r.auth === 'basic' && (!r.authName || r.authName.includes(':'))) say('Give the user name, without a colon');
    if (r.auth === 'header') {
      const problem = headerProblem({ name: r.authName, value: '' }, true);
      if (problem) say(problem);
    }
    if (r.secret && /[\u0000-\u001f\u007f]/.test(r.secret)) say('The password or key can’t hold line breaks');
    if (r.headers.some((h) => /\{\{/.test(h.value))) say('Words in double braces go in the methods, not here');
  });
export type RestRequestDto = z.infer<typeof restRequestSchema>;

export const restMethodSchema = z
  .object({
    name,
    method: z.enum(HTTP_METHODS),
    path: z.string().trim().max(2000).default('').refine((p) => !/[?#\s]/.test(p.replace(/\{\{[^{}]*\}\}/g, '')), 'Leave “?”, “#” and spaces out of the path. Query values have their own rows'),
    query: pairs(40),
    headers,
    bodyType: z.enum(REST_BODIES).default('none'),
    body: z.string().max(50_000).default(''),
  })
  .strict()
  .superRefine((m, ctx) => {
    const words = wordsIn(m);
    const odd = words.find((w) => !/^[\w.-]{1,60}$/.test(w));
    if (odd !== undefined) ctx.addIssue({ code: 'custom', message: `{{${odd}}}: a word in double braces has letters, digits, “_”, “-” and “.” only` });
    if (words.length > 40) ctx.addIssue({ code: 'custom', message: 'A method can have 40 words in double braces' });
    if (m.bodyType === 'json' && m.method !== 'GET' && m.method !== 'HEAD') {
      try {
        // A digit is JSON with or without quotes around it.
        JSON.parse(m.body.replace(/\{\{[^{}]*\}\}/g, '0'));
      } catch {
        ctx.addIssue({ code: 'custom', message: 'The body isn’t valid JSON' });
      }
    }
  });
export type RestMethodDto = z.infer<typeof restMethodSchema>;

export const sendSchema = z.object({ values: z.record(z.string().max(60), z.string().max(10_000)).default({}) }).strict().default({ values: {} });
export type SendDto = z.infer<typeof sendSchema>;
