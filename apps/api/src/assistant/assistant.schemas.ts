import { z } from 'zod';
import { AI_PROVIDERS } from '../database/schema.js';
import { TOOL_NAMES } from './flowdesk.tools.js';

const agent = z.object({
  name: z.string().trim().min(2).max(60),
  provider: z.enum(AI_PROVIDERS),
  model: z.string().trim().min(2).max(100),
  /** Write-only: never sent back. Required when adding an agent; leave out to keep the stored one. */
  apiKey: z.string().trim().min(10).max(500),
  instructions: z.string().trim().max(4000).default(''),
  tools: z.array(z.enum(TOOL_NAMES)).max(TOOL_NAMES.length).default([]),
  chat: z.enum(['off', 'everyone', 'staff']).default('everyone'),
  enabled: z.boolean().default(true),
});
export const createAgentSchema = agent.strict();
export type CreateAgentDto = z.infer<typeof createAgentSchema>;
export const updateAgentSchema = agent.partial().strict();
export type UpdateAgentDto = z.infer<typeof updateAgentSchema>;

export const chatSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(8000) }))
    .min(1)
    .max(40)
    .refine((m) => m.at(-1)?.role === 'user', 'The last message must be yours'),
  /** Speaking as the portal's AgentDesk, under its name. */
  via: z.literal('virtual-agent').optional(),
  /** The session this message continues (from the last answer); a new one starts without it. */
  sessionId: z.uuid().optional(),
  /** The page the chat was opened on, for the session record. */
  page: z.string().max(300).optional(),
});
export type ChatDto = z.infer<typeof chatSchema>;

/** A change the agent suggested, sent back by the person who clicked it. */
export const agentActionSchema = chatSchema
  .pick({ via: true, sessionId: true, page: true })
  .extend({ tool: z.enum(['create_ticket', 'add_comment', 'change_status']), input: z.record(z.string(), z.unknown()) })
  .strict();
export type AgentActionDto = z.infer<typeof agentActionSchema>;

export const updateVirtualAgentSchema = z
  .object({
    enabled: z.boolean(),
    name: z.string().trim().min(2).max(40),
    greeting: z.string().trim().max(500),
    agentId: z.uuid().nullable(),
  })
  .partial()
  .strict();
export type UpdateVirtualAgentDto = z.infer<typeof updateVirtualAgentSchema>;

export const createTokenSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    access: z.enum(['read', 'write']).default('read'),
    /** Every token ends: one that's forgotten shouldn't open the desk for ever. */
    expiresInDays: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365)]).default(90),
  })
  .strict();
export type CreateTokenDto = z.infer<typeof createTokenSchema>;
