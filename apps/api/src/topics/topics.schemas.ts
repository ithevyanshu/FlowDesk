import { z } from 'zod';
import { PRIORITIES, TICKET_STATUSES, TOPIC_AUDIENCES } from '../database/schema.js';

/** Text a node shows or saves; {name} puts in a variable, such as {user_first_name} or {ticket}. */
const template = (max: number) => z.string().trim().max(max);
/** A variable's name: what {name} refers to later in the flow. */
export const variableSchema = z.string().regex(/^[a-z][a-z0-9_]{0,29}$/, 'Use lower-case letters, digits and _, starting with a letter');

/** Each kind of block in the designer, with what it needs. */
export const NODE_DATA = {
  start: z.object({}).strip(),
  message: z.object({ text: template(2000).min(1, 'Write the message') }).strip(),
  ask: z
    .object({
      question: template(500).min(1, 'Write the question'),
      variable: variableSchema,
      /** Buttons to pick from, each with its own way out; none means a typed answer. */
      choices: z.array(z.string().trim().min(1).max(60)).max(8).default([]),
    })
    .strip(),
  condition: z
    .object({
      variable: variableSchema,
      operator: z.enum(['equals', 'contains', 'is_empty', 'not_empty']),
      value: template(200).default(''),
    })
    .strip(),
  search_articles: z.object({ query: template(200).min(1, 'Say what to search for') }).strip(),
  create_incident: z
    .object({
      title: template(200).min(1, 'Give the incident a title'),
      description: template(20_000).default(''),
      priority: z.enum(PRIORITIES).nullable().default(null),
      variable: variableSchema.default('ticket'),
    })
    .strip(),
  create_request: z
    .object({
      catalogItemId: z.uuid('Pick a catalog item'),
      title: template(200).default(''),
      description: template(20_000).default(''),
      variable: variableSchema.default('ticket'),
    })
    .strip(),
  update_ticket: z
    .object({
      ref: template(60).min(1, 'Say which ticket, such as {ticket}'),
      action: z.enum(['comment', 'status', 'priority']),
      value: template(10_000).min(1, 'Say what to set'),
      /** For a status change that needs one: the reason (on hold) or resolution. */
      note: template(20_000).default(''),
    })
    .strip()
    .refine((d) => d.action !== 'status' || (TICKET_STATUSES as readonly string[]).includes(d.value), { message: 'Pick a status', path: ['value'] })
    .refine((d) => d.action !== 'priority' || (PRIORITIES as readonly string[]).includes(d.value), { message: 'Pick a priority', path: ['value'] }),
  create_article: z
    .object({
      title: template(150).min(1, 'Give the article a title'),
      body: template(50_000).min(1, 'Write the article'),
      variable: variableSchema.default('article'),
    })
    .strip(),
  end: z.object({ text: template(2000).default('') }).strip(),
} as const;
export type NodeType = keyof typeof NODE_DATA;
export const NODE_TYPES = Object.keys(NODE_DATA) as NodeType[];

const id = z.string().min(1).max(64);
const node = z.object({
  id,
  type: z.enum(NODE_TYPES as [NodeType, ...NodeType[]]),
  position: z.object({ x: z.number().finite(), y: z.number().finite() }),
  data: z.record(z.string(), z.unknown()).default({}),
});
const edge = z.object({ id, source: id, sourceHandle: z.string().max(40).nullable().optional(), target: id });

/** The ways out of a node, by its type and data. */
export function handlesOf(type: NodeType, data: Record<string, unknown>): string[] {
  if (type === 'end') return [];
  if (type === 'condition') return ['yes', 'no'];
  if (type === 'ask') {
    const choices = (data.choices as string[] | undefined) ?? [];
    return choices.length ? choices.map((_, i) => `choice-${i}`) : ['next'];
  }
  return ['next'];
}

export const flowSchema = z
  .object({ nodes: z.array(node).min(1).max(100), edges: z.array(edge).max(300) })
  .transform((flow, ctx) => {
    const nodes = flow.nodes.map((n, i) => {
      const parsed = NODE_DATA[n.type].safeParse(n.data);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) ctx.addIssue({ code: 'custom', message: `${n.type} block: ${issue.message}`, path: ['nodes', i, 'data', ...issue.path] });
        return n;
      }
      return { ...n, data: parsed.data as Record<string, unknown> };
    });
    const ids = new Set(nodes.map((n) => n.id));
    if (ids.size !== nodes.length) ctx.addIssue({ code: 'custom', message: 'Two blocks share an id', path: ['nodes'] });
    if (nodes.filter((n) => n.type === 'start').length !== 1) ctx.addIssue({ code: 'custom', message: 'A topic has exactly one Start block', path: ['nodes'] });
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const used = new Set<string>();
    const edges = flow.edges.map((e) => ({ ...e, sourceHandle: e.sourceHandle ?? 'next' }));
    edges.forEach((e, i) => {
      const from = byId.get(e.source);
      if (!from || !byId.has(e.target)) return ctx.addIssue({ code: 'custom', message: 'An arrow points at a missing block', path: ['edges', i] });
      if (byId.get(e.target)!.type === 'start') ctx.addIssue({ code: 'custom', message: 'Nothing can lead back into Start', path: ['edges', i] });
      if (!handlesOf(from.type, from.data).includes(e.sourceHandle)) ctx.addIssue({ code: 'custom', message: `A ${from.type} block has no way out called ${e.sourceHandle}`, path: ['edges', i] });
      const key = `${e.source}:${e.sourceHandle}`;
      if (used.has(key)) ctx.addIssue({ code: 'custom', message: 'One way out can lead to only one block', path: ['edges', i] });
      used.add(key);
    });
    return { nodes, edges };
  });

const keywords = z
  .array(z.string().trim().toLowerCase().min(2).max(40))
  .max(20)
  .transform((k) => [...new Set(k)]);

export const createTopicSchema = z
  .object({
    name: z.string().trim().min(3).max(60),
    description: z.string().trim().max(300).default(''),
    keywords: keywords.default([]),
    audience: z.enum(TOPIC_AUDIENCES).default('both'),
    flow: flowSchema,
    enabled: z.boolean().default(false),
  })
  .strict();
export type CreateTopicDto = z.infer<typeof createTopicSchema>;

export const updateTopicSchema = z
  .object({
    name: z.string().trim().min(3).max(60),
    description: z.string().trim().max(300),
    keywords,
    audience: z.enum(TOPIC_AUDIENCES),
    flow: flowSchema,
    enabled: z.boolean(),
  })
  .partial()
  .strict();
export type UpdateTopicDto = z.infer<typeof updateTopicSchema>;

export const whereSchema = z.enum(['portal', 'desk']);
export type Where = z.infer<typeof whereSchema>;

/** One turn of a running topic: start it, or answer the question it is waiting on. */
export const runTopicSchema = z
  .object({
    where: whereSchema,
    /** Where it stopped and what it knows, as the last turn returned it. */
    state: z
      .object({
        at: z.string().min(1).max(64),
        vars: z.record(variableSchema, z.string().max(2000)).refine((v) => Object.keys(v).length <= 40, 'Too many variables'),
        sig: z.string().max(100),
      })
      .optional(),
    answer: z.string().trim().min(1).max(2000).optional(),
  })
  .strict()
  .refine((r) => !r.state === !r.answer, 'Send an answer with the state, or neither to start');
export type RunTopicDto = z.infer<typeof runTopicSchema>;
