import { BadGatewayException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AiService } from '@nestjs/ai';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq } from 'drizzle-orm';
import type { Request } from 'express';
import type { Db } from '../database/db.js';
import { aiAgents, auditLog, organisations, type VirtualAgentSettings } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { hasRole, isStaff, type User } from '../users/user.js';
import type { ChatDto, CreateAgentDto, UpdateAgentDto, UpdateVirtualAgentDto } from './assistant.schemas.js';
import { TOOL_NAMES, TOOLS, type ToolName } from './flowdesk.tools.js';
import { appUrl } from './links.js';
import { ModelFactory } from './model-factory.js';
import { decryptSecret, encryptSecret } from './secrets.js';
import { StatusPolicy } from '../status/status.policy.js';
import { StatusService } from '../status/status.service.js';
import { TopicsService } from '../topics/topics.service.js';
import { AgentSessionsService } from '../agent-sessions/agent-sessions.service.js';
import type { AgentSessionToolCall } from '../database/schema.js';

type AgentRow = typeof aiAgents.$inferSelect;

/** An agent as admins see it: everything but the key itself. */
const view = ({ apiKeyEncrypted: _key, orgId: _org, ...agent }: AgentRow) => agent;

const hint = (key: string) => `…${key.slice(-4)}`;

/**
 * AI agents admins add to a workspace: Claude, ChatGPT or Gemini, on the workspace's own
 * provider key. People chat with the ones shown as assistants, and an agent calls only the
 * FlowDesk tools it was given, always as the person it is talking to.
 */
@Injectable()
export class AgentsService {
  private readonly logger = new Logger(AgentsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly ai: AiService,
    private readonly models: ModelFactory,
    private readonly topics: TopicsService,
    private readonly sessions: AgentSessionsService,
    private readonly status: StatusService,
    private readonly statusPolicy: StatusPolicy,
  ) {}

  private admin(user: User) {
    if (!hasRole(user, 'admin')) throw new ForbiddenException('Only admins manage AI agents');
  }

  private async row(id: string) {
    const [row] = await this.db
      .select()
      .from(aiAgents)
      .where(and(eq(aiAgents.id, id), inOrg(aiAgents.orgId)));
    if (!row) throw new NotFoundException('Agent not found');
    return row;
  }

  async list(user: User) {
    this.admin(user);
    const rows = await this.db.select().from(aiAgents).where(inOrg(aiAgents.orgId)).orderBy(asc(aiAgents.name));
    return rows.map(view);
  }

  async get(user: User, id: string) {
    this.admin(user);
    return view(await this.row(id));
  }

  async create(user: User, input: CreateAgentDto) {
    this.admin(user);
    const { apiKey, ...rest } = input;
    const [row] = await this.db.transaction(async (tx) => {
      const created = await tx
        .insert(aiAgents)
        .values({ ...rest, orgId: orgId(), apiKeyEncrypted: encryptSecret(apiKey), apiKeyHint: hint(apiKey) })
        .returning();
      await tx.insert(auditLog).values({
        orgId: orgId(),
        entityType: 'ai_agent',
        entityId: created[0].id,
        actorId: user.id,
        action: 'created',
        changes: { name: { from: null, to: rest.name }, model: { from: null, to: `${rest.provider}/${rest.model}` } },
      });
      return created;
    });
    return view(row);
  }

  async update(user: User, id: string, input: UpdateAgentDto) {
    this.admin(user);
    const before = await this.row(id);
    const { apiKey, ...rest } = input;
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [key, to] of Object.entries(rest)) {
      const from = before[key as keyof typeof rest];
      if (JSON.stringify(from) !== JSON.stringify(to)) changes[key] = { from, to };
    }
    if (apiKey) changes.apiKey = { from: before.apiKeyHint, to: hint(apiKey) };
    if (!Object.keys(changes).length) return view(before);
    const [row] = await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(aiAgents)
        .set({ ...rest, ...(apiKey && { apiKeyEncrypted: encryptSecret(apiKey), apiKeyHint: hint(apiKey) }), updatedAt: new Date() })
        .where(eq(aiAgents.id, id))
        .returning();
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'ai_agent', entityId: id, actorId: user.id, action: 'updated', changes });
      return updated;
    });
    return view(row);
  }

  async remove(user: User, id: string) {
    this.admin(user);
    const before = await this.row(id);
    await this.db.transaction(async (tx) => {
      await tx.delete(aiAgents).where(eq(aiAgents.id, id));
      const va = await this.settings();
      if (va.agentId === id) await tx.update(organisations).set({ virtualAgent: { ...va, agentId: null } }).where(eq(organisations.id, orgId()));
      await tx.insert(auditLog).values({
        orgId: orgId(),
        entityType: 'ai_agent',
        entityId: id,
        actorId: user.id,
        action: 'deleted',
        changes: { name: { from: before.name, to: null } },
      });
    });
  }

  /** The assistants this person can chat with. */
  async available(user: User) {
    const rows = await this.db
      .select({ id: aiAgents.id, name: aiAgents.name, provider: aiAgents.provider, chat: aiAgents.chat, tools: aiAgents.tools })
      .from(aiAgents)
      .where(and(inOrg(aiAgents.orgId), eq(aiAgents.enabled, true)))
      .orderBy(asc(aiAgents.name));
    return rows
      .filter((a) => a.chat === 'everyone' || (a.chat === 'staff' && isStaff(user)))
      .map(({ chat: _chat, ...a }) => a);
  }

  /**
   * One turn of a conversation: the agent may call its tools, as this person, before it answers.
   * Every turn, answered or not, is added to the person's session record.
   */
  async chat(user: User, id: string, { messages, via, sessionId, page }: ChatDto, request: Request) {
    const agent = await this.row(id);
    const va = via === 'virtual-agent' ? await this.settings() : null;
    // AgentDesk's AI answers everyone in the portal, whatever its own chat setting.
    const asVirtualAgent = !!va?.enabled && va.agentId === agent.id;
    const allowed = agent.enabled && (asVirtualAgent || agent.chat === 'everyone' || (agent.chat === 'staff' && isStaff(user)));
    if (!allowed) throw new NotFoundException('Agent not found');
    const tools = agent.tools.filter((t): t is ToolName => (TOOL_NAMES as string[]).includes(t));
    const turn = {
      agent: { id: agent.id, name: asVirtualAgent ? va!.name : agent.name },
      surface: asVirtualAgent ? ('portal' as const) : ('desk' as const),
      page,
      sessionId,
      said: messages.at(-1)!.content,
    };
    try {
      const result = await this.ai.generateText({
        model: this.models.create(agent.provider, agent.model, decryptSecret(agent.apiKeyEncrypted)),
        instructions: await this.instructions(asVirtualAgent ? { ...agent, name: va!.name } : agent, user, tools, asVirtualAgent ? 'portal' : 'desk'),
        messages,
        tools,
        caller: { request },
        maxSteps: 8,
        timeout: '60s',
        label: 'agent-chat',
      });
      const calls: AgentSessionToolCall[] = result.toolResults.map((r) => ({
        tool: r.toolName,
        label: TOOLS[r.toolName as ToolName]?.label ?? r.toolName,
        input: r.input,
        ok: !r.error,
        ...(r.error && { error: r.error.slice(0, 500) }),
      }));
      const raised = result.toolResults
        .filter((r) => r.toolName === 'create_ticket' && !r.error)
        .map((r) => (r.output as { number?: unknown } | undefined)?.number)
        .filter((n): n is string => typeof n === 'string');
      const session = await this.sessions.record(user, { ...turn, reply: result.text, tools: calls, tickets: raised });
      return {
        reply: result.text,
        actions: result.toolCalls.map((c) => ({ tool: c.toolName, label: TOOLS[c.toolName as ToolName]?.label ?? c.toolName })),
        sessionId: session,
      };
    } catch (error) {
      this.logger.warn(`Agent ${agent.name} (${agent.provider}/${agent.model}) failed: ${String(error)}`);
      const message = `${agent.name} couldn't answer: ${providerMessage(error)}`;
      const session = await this.sessions.record(user, { ...turn, reply: message, failed: true }).catch(() => undefined);
      throw new BadGatewayException({ message, sessionId: session });
    }
  }

  private async settings(): Promise<VirtualAgentSettings> {
    const [org] = await this.db.select({ va: organisations.virtualAgent }).from(organisations).where(eq(organisations.id, orgId()));
    return org!.va;
  }

  /** The portal's AgentDesk, for everyone: its name, greeting, and the AI behind it if one is on. */
  async virtualAgent() {
    const va = await this.settings();
    const [agent] = va.agentId
      ? await this.db
          .select({ id: aiAgents.id, name: aiAgents.name, enabled: aiAgents.enabled, tools: aiAgents.tools })
          .from(aiAgents)
          .where(and(eq(aiAgents.id, va.agentId), inOrg(aiAgents.orgId)))
      : [];
    return {
      enabled: va.enabled,
      name: va.name,
      greeting: va.greeting,
      agentId: va.agentId,
      ai: agent?.enabled ? { id: agent.id, name: agent.name, tools: agent.tools } : null,
    };
  }

  async updateVirtualAgent(user: User, input: UpdateVirtualAgentDto) {
    this.admin(user);
    const before = await this.settings();
    if (input.agentId) await this.row(input.agentId);
    const after = { ...before, ...input };
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of Object.keys(input) as (keyof VirtualAgentSettings)[]) {
      if (before[key] !== after[key]) changes[key] = { from: before[key], to: after[key] };
    }
    if (Object.keys(changes).length) {
      await this.db.transaction(async (tx) => {
        await tx.update(organisations).set({ virtualAgent: after, updatedAt: new Date() }).where(eq(organisations.id, orgId()));
        await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'organisation', entityId: orgId(), actorId: user.id, action: 'virtual_agent_updated', changes });
      });
    }
    return this.virtualAgent();
  }

  /** Admins check an agent's key and model with one small call. */
  async check(user: User, id: string) {
    this.admin(user);
    const agent = await this.row(id);
    try {
      const { text } = await this.ai.generateText({
        model: this.models.create(agent.provider, agent.model, decryptSecret(agent.apiKeyEncrypted)),
        prompt: 'Reply with the single word: ready',
        timeout: '30s',
        retry: { attempts: 1 },
        label: 'agent-check',
      });
      return { ok: true, reply: text.trim().slice(0, 200) };
    } catch (error) {
      return { ok: false, reply: providerMessage(error) };
    }
  }

  private async instructions(agent: AgentRow, user: User, tools: ToolName[], where: 'portal' | 'desk') {
    const [org] = await this.db.select({ name: organisations.name }).from(organisations).where(eq(organisations.id, orgId()));
    const topics = await this.topics.available(user, where);
    const notices = this.statusPolicy.read(user) ? await this.status.active(user) : [];
    const writes = tools.filter((t) => TOOLS[t].write);
    return [
      `You are ${agent.name}, an assistant inside FlowDesk, the IT service desk of ${org?.name ?? 'this organisation'} (${appUrl()}).`,
      `You are talking to ${user.name}, whose roles are: ${user.roles.join(', ')}.`,
      tools.length
        ? 'Use your tools to look things up rather than guessing. Every tool acts as this person, with their permissions; if a tool is refused, say so plainly.'
        : 'You have no tools: answer from general knowledge, and say when the service desk should be asked instead.',
      writes.length
        ? 'Before raising a ticket, look for a help article that answers it. Before you raise a ticket, add a comment or change a status, say what you will do and wait for a yes, unless the person asked for exactly that.'
        : '',
      'Link tickets and articles with the URLs the tools return. Keep answers short and plain.',
      notices.length
        ? [
            'These services have trouble right now, and the desk is on it. When what the person describes fits one, tell them so before offering to raise a ticket, and only raise one if theirs is something else. If that notice has a marker, end your reply with it, exactly as written: the chat turns it into a button that adds them to the incident.',
            ...notices.map((n) => {
              const on = n.services.map((s) => `${s.name}: ${s.status.replace('_', ' ')}`).join(', ');
              const latest = (n.updates[0]?.body ?? '').replace(/\s+/g, ' ').slice(0, 500);
              return `- ${n.title} (${on}). Latest: ${latest}${n.canJoin ? ` [[notice:${n.id}]]` : n.joined ? ' They are already on its incident.' : ''}`;
            }),
          ].join('\n')
        : '',
      topics.length
        ? [
            'These guided topics walk the person through a task step by step. When one fits what they want, say so in a sentence and end your reply with its marker, exactly as written; the chat turns it into a button. Offer at most one.',
            ...topics.map((t) => `- ${t.name}${t.description ? `: ${t.description}` : ''} [[topic:${t.id}]]`),
          ].join('\n')
        : '',
      agent.instructions,
    ]
      .filter(Boolean)
      .join('\n');
  }
}

/** A provider's refusal in a sentence, without anything secret (keys never reach messages). */
function providerMessage(error: unknown) {
  const e = error as { message?: string; statusCode?: number; cause?: { message?: string } };
  const message = (e?.cause?.message ?? e?.message ?? 'no answer').replace(/\s+/g, ' ');
  if (e?.statusCode === 401 || /api key|apikey|x-api-key|unauthori[sz]ed/i.test(message)) return 'the provider refused the API key';
  return message.slice(0, 200);
}
