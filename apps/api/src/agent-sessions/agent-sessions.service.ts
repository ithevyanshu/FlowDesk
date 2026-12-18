import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { agentSessions, type AgentSessionMessage, type AgentSessionToolCall } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { hasRole, type User } from '../users/user.js';

const DAY = 24 * 60 * 60 * 1000;
/** Transcripts are deleted this long after the session started. */
export const KEEP_DAYS = 90;
/** A session nobody has written to for this long counts as ended. */
export const IDLE_MS = 60 * 60 * 1000;

/** One turn to record: what the person said, and the agent's answer or failure. */
export interface AgentTurn {
  agent: { id: string; name: string };
  surface: 'desk' | 'portal';
  page?: string;
  /** The session this turn continues; a new one starts without it (or when it can't continue). */
  sessionId?: string;
  said: string;
  reply: string;
  failed?: boolean;
  tools?: AgentSessionToolCall[];
  /** Numbers of tickets the agent raised in this turn. */
  tickets?: string[];
}

/**
 * A record of every AI agent session, from the desk's Agent Panel and the portal's AgentDesk
 * alike: who, which agent, where, when it started and ended, every message, the tools the agent
 * called and the tickets it raised. Admins read them; they are deleted after 90 days.
 */
@Injectable()
export class AgentSessionsService {
  constructor(@InjectDrizzle() private readonly db: Db) {}

  /** Adds a turn to the person's session, starting one if needed. Returns the session's id. */
  async record(user: User, turn: AgentTurn, now = new Date()) {
    const at = now.toISOString();
    const added: AgentSessionMessage[] = [
      { role: 'user', content: turn.said, at },
      { role: 'assistant', content: turn.reply, at, ...(turn.tools?.length && { tools: turn.tools }), ...(turn.failed && { failed: true }) },
    ];
    const tickets = turn.tickets ?? [];
    const toolCount = turn.tools?.length ?? 0;
    if (turn.sessionId) {
      // Only the person's own open session, with the same agent, carries on.
      const [updated] = await this.db
        .update(agentSessions)
        .set({
          messages: sql`${agentSessions.messages} || ${JSON.stringify(added)}::jsonb`,
          tickets: sql`${agentSessions.tickets} || array(select jsonb_array_elements_text(${JSON.stringify(tickets)}::jsonb))`,
          toolCalls: sql`${agentSessions.toolCalls} + ${toolCount}`,
          lastActivityAt: now,
        })
        .where(
          and(
            eq(agentSessions.id, turn.sessionId),
            inOrg(agentSessions.orgId),
            eq(agentSessions.userId, user.id),
            eq(agentSessions.agentId, turn.agent.id),
            isNull(agentSessions.endedAt),
          ),
        )
        .returning({ id: agentSessions.id });
      if (updated) return updated.id;
    }
    const [created] = await this.db
      .insert(agentSessions)
      .values({
        orgId: orgId(),
        userId: user.id,
        userName: user.name,
        agentId: turn.agent.id,
        agentName: turn.agent.name,
        surface: turn.surface,
        page: (turn.page ?? '').slice(0, 300),
        messages: added,
        tickets,
        toolCalls: toolCount,
        startedAt: now,
        lastActivityAt: now,
      })
      .returning({ id: agentSessions.id });
    return created.id;
  }

  /** The person closed the conversation (New conversation, or left). */
  async end(user: User, id: string, now = new Date()) {
    await this.db
      .update(agentSessions)
      .set({ endedAt: now })
      .where(and(eq(agentSessions.id, id), inOrg(agentSessions.orgId), eq(agentSessions.userId, user.id), isNull(agentSessions.endedAt)));
  }

  private admin(user: User) {
    if (!hasRole(user, 'admin')) throw new ForbiddenException('Only admins read agent sessions');
  }

  /** The workspace's sessions, newest first, without their messages. */
  async list(user: User) {
    this.admin(user);
    const rows = await this.db
      .select({
        id: agentSessions.id,
        userId: agentSessions.userId,
        userName: agentSessions.userName,
        agentId: agentSessions.agentId,
        agentName: agentSessions.agentName,
        surface: agentSessions.surface,
        page: agentSessions.page,
        tickets: agentSessions.tickets,
        toolCalls: agentSessions.toolCalls,
        messageCount: sql<number>`jsonb_array_length(${agentSessions.messages})::int`,
        startedAt: agentSessions.startedAt,
        lastActivityAt: agentSessions.lastActivityAt,
        endedAt: agentSessions.endedAt,
      })
      .from(agentSessions)
      .where(inOrg(agentSessions.orgId))
      .orderBy(desc(agentSessions.startedAt))
      .limit(1000);
    return rows;
  }

  async get(user: User, id: string) {
    this.admin(user);
    const [row] = await this.db
      .select()
      .from(agentSessions)
      .where(and(eq(agentSessions.id, id), inOrg(agentSessions.orgId)));
    if (!row) throw new NotFoundException('Session not found');
    const { orgId: _org, ...session } = row;
    return session;
  }

  /**
   * The daily housekeeping, across every workspace: sessions idle for an hour are ended (at
   * their last message), and sessions that started more than 90 days ago are deleted.
   */
  async prune(now = new Date()) {
    const ended = await this.db
      .update(agentSessions)
      .set({ endedAt: agentSessions.lastActivityAt })
      .where(and(isNull(agentSessions.endedAt), lt(agentSessions.lastActivityAt, new Date(now.getTime() - IDLE_MS))))
      .returning({ id: agentSessions.id });
    const deleted = await this.db
      .delete(agentSessions)
      .where(lt(agentSessions.startedAt, new Date(now.getTime() - KEEP_DAYS * DAY)))
      .returning({ id: agentSessions.id });
    return { ended: ended.length, deleted: deleted.length };
  }
}
