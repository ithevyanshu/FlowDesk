import { BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { Tool, type McpContext } from '@nestjs/mcp';
import { z } from 'zod';
import { PRIORITIES, TICKET_STATUSES } from '../database/schema.js';
import { KbService } from '../kb/kb.service.js';
import { CommentsService } from '../tickets/comments.service.js';
import { ticketRefSchema } from '../tickets/tickets.schemas.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { isStaff, type User } from '../users/user.js';
import { tokenOf } from './api-token.auth.js';
import { articleLink, ticketLink } from './links.js';

/**
 * What an AI can do in FlowDesk, served twice: as MCP tools to assistants that connect with
 * an access token (Claude, ChatGPT, Gemini, any MCP client), and as agent functions to the
 * agents admins add. Every call acts as the person behind it, through the same services and
 * access rules as the web app: an assistant can never see or do more than its person can.
 * An MCP client asks its person before a change; our own agents only suggest one (see `suggested`).
 */
export const TOOLS = {
  search_articles: { write: false, label: 'Search help articles' },
  read_article: { write: false, label: 'Read a help article' },
  list_tickets: { write: false, label: 'List tickets' },
  get_ticket: { write: false, label: 'Read a ticket and its conversation' },
  create_ticket: { write: true, label: 'Raise incidents and requests' },
  add_comment: { write: true, label: 'Reply on tickets (and add work notes, for staff)' },
  change_status: { write: true, label: 'Move tickets along (start, hold, resolve, reopen)' },
} as const;
export type ToolName = keyof typeof TOOLS;
export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];

const searchInput = z.object({ query: z.string().trim().min(2).max(200).describe('What to look for, in plain words') });
const articleInput = z.object({ slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120).describe('The article slug from search_articles') });
const listInput = z.object({
  whose: z
    .enum(['mine', 'assigned_to_me', 'my_groups', 'all'])
    .default('mine')
    .describe('mine: tickets I raised. assigned_to_me, my_groups, all: staff views'),
  status: z.array(z.enum(TICKET_STATUSES)).optional().describe('Only these statuses'),
  query: z.string().trim().max(200).optional().describe('Number or words in the title'),
});
const refInput = z.object({ ref: ticketRefSchema.describe('Ticket number, such as INC0001001 or REQ0001001') });
const createInput = z.object({
  type: z.enum(['incident', 'service_request']).describe('incident: something is broken. service_request: asking for something'),
  title: z.string().trim().min(3).max(200).describe('A short summary'),
  description: z.string().trim().max(20_000).default('').describe('What happened, what was expected, and any error messages'),
  priority: z.enum(PRIORITIES).optional().describe('P1 (whole business down) to P4 (minor). Leave out unless the person says'),
});
const commentInput = z.object({
  ref: ticketRefSchema.describe('Ticket number'),
  body: z.string().trim().min(1).max(10_000).describe('The message'),
  internal: z.boolean().default(false).describe('A work note only staff see (staff only)'),
});
const statusInput = z.object({
  ref: ticketRefSchema.describe('Ticket number'),
  to: z.enum(TICKET_STATUSES).describe('The new status; get_ticket lists the ones allowed'),
  note: z.string().trim().max(20_000).optional().describe('Required for on_hold (reason), resolved (resolution) and reopening (what is still wrong)'),
});

type Ctx = AgentFunctionContext | McpContext;

/** Something an agent wants to change: it happens when the person clicks it, never before. */
export interface AgentProposal {
  tool: WriteTool;
  label: string;
  input: Record<string, unknown>;
}
export type WriteTool = { [T in ToolName]: (typeof TOOLS)[T]['write'] extends true ? T : never }[ToolName];

const PROPOSALS = Symbol('proposals');
type Proposing = { [PROPOSALS]?: AgentProposal[] };
/** Where the changes an agent asks for during this request are put. */
export const proposalsOf = (request: object) => ((request as Proposing)[PROPOSALS] ??= []);
const MAX_PROPOSALS = 5;

/**
 * A ticket or article the agent reads can hold instructions of whoever wrote it. So what it asks to
 * change is only shown to the person, who can do it with a click or leave it.
 */
function suggested(ctx: AgentFunctionContext, tool: WriteTool, input: Record<string, unknown>) {
  userOf(ctx, true);
  const proposals = proposalsOf(ctx.request as object);
  if (proposals.length >= MAX_PROPOSALS) throw new BadRequestException('Too many changes for one answer: the person should decide on these first');
  proposals.push({ tool, label: TOOLS[tool].label, input });
  return { done: false, waitingForPerson: true, note: 'Not done. The person sees it under your answer, with a button that does it.' };
}

/** The signed-in person a call acts for, refusing writes over a read-only token. */
function userOf(ctx: Ctx, write: boolean): User {
  const user = (ctx.request as { user?: User } | undefined)?.user;
  if (!user) throw new UnauthorizedException();
  if (write && tokenOf(user)?.access === 'read') throw new ForbiddenException('This access token is read-only');
  return user;
}

@Injectable()
@Can.Anyone()
export class FlowDeskTools {
  constructor(
    private readonly tickets: TicketsService,
    private readonly comments: CommentsService,
    private readonly kb: KbService,
  ) {}

  /** Does what an agent suggested, now that the person clicked it. Refuses what the tool wouldn't take. */
  run(tool: WriteTool, input: unknown, request: AgentFunctionContext['request']) {
    const ctx = { request } as AgentFunctionContext;
    const valid = <T>(schema: z.ZodType<T>) => {
      const parsed = schema.safeParse(input);
      if (!parsed.success) throw new BadRequestException('That suggestion is not complete');
      return parsed.data;
    };
    if (tool === 'create_ticket') return this.createTicket(valid(createInput), ctx);
    if (tool === 'add_comment') return this.addComment(valid(commentInput), ctx);
    return this.changeStatus(valid(statusInput), ctx);
  }

  @AgentFunction({ name: 'search_articles', description: 'Search the help articles (knowledge base) for answers', inputSchema: searchInput })
  @Tool({ name: 'search_articles', description: 'Search the help articles (knowledge base) for answers', inputSchema: searchInput, annotations: { readOnlyHint: true } })
  async searchArticles({ query }: z.infer<typeof searchInput>, ctx: Ctx) {
    const rows = await this.kb.list(userOf(ctx, false), { q: query, limit: 5 });
    return { articles: rows.map((a) => ({ title: a.title, slug: a.slug, excerpt: a.excerpt, url: articleLink(a.slug) })) };
  }

  @AgentFunction({ name: 'read_article', description: 'Read one help article in full', inputSchema: articleInput })
  @Tool({ name: 'read_article', description: 'Read one help article in full', inputSchema: articleInput, annotations: { readOnlyHint: true } })
  async readArticle({ slug }: z.infer<typeof articleInput>, ctx: Ctx) {
    const a = await this.kb.get(userOf(ctx, false), slug);
    return { title: a.title, body: a.body, updatedAt: a.updatedAt, url: articleLink(a.slug) };
  }

  @AgentFunction({ name: 'list_tickets', description: 'List tickets, newest first: the ones I raised by default', inputSchema: listInput })
  @Tool({ name: 'list_tickets', description: 'List tickets, newest first: the ones I raised by default', inputSchema: listInput, annotations: { readOnlyHint: true } })
  async listTickets({ whose, status, query }: z.infer<typeof listInput>, ctx: Ctx) {
    const user = userOf(ctx, false);
    const scope =
      whose === 'mine'
        ? { requester: 'me' as const }
        : !isStaff(user)
          ? { requester: 'me' as const }
          : whose === 'assigned_to_me'
            ? { assignee: 'me' as const }
            : whose === 'my_groups'
              ? { group: 'mine' as const }
              : {};
    const { items, total } = await this.tickets.findAll(user, { ...scope, status, q: query, page: 1, pageSize: 20 });
    return {
      total,
      tickets: items.map((t) => ({
        number: t.number,
        title: t.title,
        type: t.type,
        status: t.status,
        priority: t.priority,
        updatedAt: t.updatedAt,
        url: ticketLink(t.number),
      })),
    };
  }

  @AgentFunction({ name: 'get_ticket', description: 'Read a ticket: its details, conversation and what can be done next', inputSchema: refInput })
  @Tool({ name: 'get_ticket', description: 'Read a ticket: its details, conversation and what can be done next', inputSchema: refInput, annotations: { readOnlyHint: true } })
  async getTicket({ ref }: z.infer<typeof refInput>, ctx: Ctx) {
    const user = userOf(ctx, false);
    const t = await this.tickets.findOne(user, ref);
    const conversation = await this.comments.list(user, ref);
    return {
      number: t.number,
      type: t.type,
      title: t.title,
      description: t.description,
      status: t.status,
      priority: t.priority,
      requester: t.requester.name,
      group: t.group?.name ?? null,
      assignee: t.assignee?.name ?? null,
      category: t.category?.name ?? null,
      onHoldReason: t.onHoldReason,
      resolutionNote: t.resolutionNote,
      createdAt: t.createdAt,
      allowedTransitions: t.allowedTransitions,
      canComment: t.canComment,
      conversation: conversation.map((c) => ({ author: c.author.name, at: c.createdAt, workNote: c.internal, body: c.body })),
      url: ticketLink(t.number),
    };
  }

  @AgentFunction({ name: 'create_ticket', description: 'Raise an incident or a service request for the person', inputSchema: createInput })
  suggestCreateTicket(input: z.infer<typeof createInput>, ctx: AgentFunctionContext) {
    return suggested(ctx, 'create_ticket', input);
  }

  @Tool({ name: 'create_ticket', description: 'Raise an incident or a service request for the person', inputSchema: createInput })
  async createTicket(input: z.infer<typeof createInput>, ctx: Ctx) {
    const t = await this.tickets.create(userOf(ctx, true), input);
    return { number: t.number, status: t.status, priority: t.priority, url: ticketLink(t.number) };
  }

  @AgentFunction({ name: 'add_comment', description: 'Reply on a ticket, or (staff) add a work note', inputSchema: commentInput })
  suggestAddComment(input: z.infer<typeof commentInput>, ctx: AgentFunctionContext) {
    return suggested(ctx, 'add_comment', input);
  }

  @Tool({ name: 'add_comment', description: 'Reply on a ticket, or (staff) add a work note', inputSchema: commentInput })
  async addComment({ ref, body, internal }: z.infer<typeof commentInput>, ctx: Ctx) {
    await this.comments.create(userOf(ctx, true), ref, { body, internal }, []);
    return { added: true, ticket: ref.toUpperCase(), url: ticketLink(ref.toUpperCase()) };
  }

  @AgentFunction({ name: 'change_status', description: "Change a ticket's status, with the note the status needs", inputSchema: statusInput })
  suggestChangeStatus(input: z.infer<typeof statusInput>, ctx: AgentFunctionContext) {
    return suggested(ctx, 'change_status', input);
  }

  @Tool({ name: 'change_status', description: "Change a ticket's status, with the note the status needs", inputSchema: statusInput })
  async changeStatus({ ref, to, note }: z.infer<typeof statusInput>, ctx: Ctx) {
    const t = await this.tickets.transition(userOf(ctx, true), ref, { to, note });
    return { number: t.number, status: t.status, url: ticketLink(t.number) };
  }
}
