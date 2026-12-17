import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { BadRequestException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { ZodError } from 'zod';
import { AccessService } from '../access/access.service.js';
import type { Db } from '../database/db.js';
import { auditLog, topics, type TopicFlow } from '../database/schema.js';
import { createArticleSchema } from '../kb/kb.schemas.js';
import { KbService } from '../kb/kb.service.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { CommentsService } from '../tickets/comments.service.js';
import { createTicketSchema, ticketRefSchema } from '../tickets/tickets.schemas.js';
import { TicketsService } from '../tickets/tickets.service.js';
import { hasRole, isStaff, type User } from '../users/user.js';
import { NODE_DATA, type CreateTopicDto, type RunTopicDto, type UpdateTopicDto, type Where } from './topics.schemas.js';
import { ConfigRecorder } from '../config-sets/recorder.service.js';

/** What a running topic says: text, and the tickets or articles it points at. */
export interface TopicMessage {
  text: string
  links?: { kind: 'ticket' | 'article'; ref: string; label: string }[]
  failed?: boolean
}

export interface TopicTurn {
  messages: TopicMessage[]
  /** The question it is waiting on, with buttons when it has choices. */
  ask?: { question: string; choices: string[] }
  /** Send back with the answer, unchanged: `sig` proves the server handed it out. */
  state?: RunState
  done: boolean
}

/** A flow that runs longer than this in one turn has a loop with no question in it. */
const MAX_STEPS = 60;
/** Records one turn may create or change, so a loop can't flood the desk. */
const MAX_WRITES = 5;
const WRITES = new Set(['create_incident', 'create_request', 'update_ticket', 'create_article']);

type RunState = { at: string; vars: Record<string, string>; sig: string };

/**
 * Signs run state. The browser keeps the state between turns, so the server signs it, bound to
 * the topic, its saved version and the person, and takes back only what it handed out: no edited
 * answers, no jumping past a branch, no replaying someone else's run. The key comes from
 * SECRETS_KEY when it is set, else from a random key for this process (a restart then asks open
 * topics to start again).
 */
const STATE_KEY = (() => {
  const raw = Buffer.from(process.env.SECRETS_KEY ?? '', 'base64');
  return raw.length === 32 ? createHash('sha256').update('flowdesk-topic-state\0').update(raw).digest() : randomBytes(32);
})();

function stateSig(topic: { id: string; updatedAt: Date }, userId: string, at: string, vars: Record<string, string>) {
  const sorted = Object.keys(vars).sort().map((k) => [k, vars[k]]);
  return createHmac('sha256', STATE_KEY).update(JSON.stringify([topic.id, topic.updatedAt.toISOString(), userId, at, sorted])).digest('base64url');
}

function sigMatches(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

@Injectable()
export class TopicsService {
  private readonly logger = new Logger(TopicsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly tickets: TicketsService,
    private readonly comments: CommentsService,
    private readonly kb: KbService,
    private readonly access: AccessService,
    private readonly recorder: ConfigRecorder,
  ) {}

  private admin(user: User) {
    if (!hasRole(user, 'admin')) throw new ForbiddenException('Only admins design topics');
  }

  private async row(id: string) {
    const [row] = await this.db.select().from(topics).where(and(eq(topics.id, id), inOrg(topics.orgId)));
    if (!row) throw new NotFoundException('Topic not found');
    return row;
  }

  list(user: User) {
    this.admin(user);
    return this.db.select().from(topics).where(inOrg(topics.orgId)).orderBy(asc(topics.name));
  }

  async get(user: User, id: string) {
    this.admin(user);
    return this.row(id);
  }

  async create(user: User, input: CreateTopicDto) {
    this.admin(user);
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(topics).values({ ...input, orgId: orgId() }).returning();
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'topic', entityId: row!.id, actorId: user.id, action: 'created', changes: { name: { from: null, to: row!.name } } });
      await this.recorder.record(user.id, 'topics', row!.id, tx);
      return row!;
    });
  }

  async update(user: User, id: string, input: UpdateTopicDto) {
    this.admin(user);
    const before = await this.row(id);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of ['name', 'description', 'audience', 'enabled'] as const) {
      if (input[key] !== undefined && input[key] !== before[key]) changes[key] = { from: before[key], to: input[key] };
    }
    if (input.keywords && input.keywords.join() !== before.keywords.join()) changes.keywords = { from: before.keywords, to: input.keywords };
    if (input.flow) changes.flow = { from: `${before.flow.nodes.length} blocks`, to: `${input.flow.nodes.length} blocks` };
    return this.db.transaction(async (tx) => {
      const [row] = await tx.update(topics).set({ ...input, updatedAt: new Date() }).where(eq(topics.id, id)).returning();
      if (Object.keys(changes).length) {
        await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'topic', entityId: id, actorId: user.id, action: 'updated', changes });
      }
      await this.recorder.record(user.id, 'topics', id, tx);
      return row!;
    });
  }

  async remove(user: User, id: string) {
    this.admin(user);
    const before = await this.row(id);
    await this.db.transaction(async (tx) => {
      const snap = await this.recorder.before('topics', id, tx);
      await tx.delete(topics).where(eq(topics.id, id));
      await this.recorder.recordDelete(user.id, 'topics', id, snap, tx);
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'topic', entityId: id, actorId: user.id, action: 'deleted', changes: { name: { from: before.name, to: null } } });
    });
  }

  /** The switched-on topics a person can start here: the portal's, or (staff only) the desk's. */
  async available(user: User, where: Where) {
    if (where === 'desk' && !isStaff(user)) return [];
    return this.db
      .select({ id: topics.id, name: topics.name, description: topics.description, keywords: topics.keywords })
      .from(topics)
      .where(and(inOrg(topics.orgId), eq(topics.enabled, true), inArray(topics.audience, [where, 'both'])))
      .orderBy(asc(topics.name));
  }

  /** Admins can try any topic, switched on or not; everyone else runs the ones available to them. */
  private async runnable(user: User, id: string, where: Where) {
    const topic = await this.row(id).catch(() => null);
    if (topic && hasRole(user, 'admin')) return topic;
    const allowed = topic?.enabled && (topic.audience === 'both' || topic.audience === where) && (where === 'portal' || isStaff(user));
    if (!allowed) throw new NotFoundException('Topic not found');
    return topic;
  }

  /** One turn: start the topic, or take the answer to its question, then go on until the next question or the end. */
  async run(user: User, id: string, { where, state, answer }: RunTopicDto): Promise<TopicTurn> {
    const topic = await this.runnable(user, id, where);
    const { flow } = topic;
    if (state && !sigMatches(state.sig, stateSig(topic, user.id, state.at, state.vars))) {
      throw new BadRequestException('This topic has changed since it started. Start it again.');
    }
    const sign = (at: string, v: Record<string, string>): RunState => ({ at, vars: v, sig: stateSig(topic, user.id, at, v) });
    const byId = new Map(flow.nodes.map((n) => [n.id, n]));
    const next = (from: string, handle = 'next') => flow.edges.find((e) => e.source === from && (e.sourceHandle ?? 'next') === handle)?.target;
    // Who is chatting always comes from the session, never from the state sent back.
    const vars: Record<string, string> = {
      ...state?.vars,
      user_name: user.name,
      user_first_name: user.name.split(' ')[0] ?? user.name,
      user_email: user.email,
    };
    const fill = (text: unknown) => (typeof text === 'string' ? text : '').replace(/\{([a-z][a-z0-9_]*)\}/g, (_, name: string) => vars[name] ?? '');
    const messages: TopicMessage[] = [];

    let at: string | undefined;
    if (state) {
      const waiting = byId.get(state.at);
      if (waiting?.type !== 'ask') throw new BadRequestException('This topic has changed since it started. Start it again.');
      const data = NODE_DATA.ask.parse(waiting.data);
      if (data.choices.length) {
        const i = data.choices.findIndex((c) => c.toLowerCase() === answer!.toLowerCase());
        if (i < 0) return { messages: [{ text: 'Pick one of the choices.' }], ask: { question: fill(data.question), choices: data.choices }, state, done: false };
        vars[data.variable] = data.choices[i]!;
        at = next(waiting.id, `choice-${i}`);
      } else {
        vars[data.variable] = answer!;
        at = next(waiting.id);
      }
    } else {
      at = next(flow.nodes.find((n) => n.type === 'start')!.id);
    }

    let writes = 0;
    for (let steps = 0; at && steps < MAX_STEPS; steps++) {
      const node = byId.get(at)!;
      if (WRITES.has(node.type) && ++writes > MAX_WRITES) {
        messages.push({ text: `This topic tried to change more than ${MAX_WRITES} records at once, so it stopped. Tell an admin.`, failed: true });
        return { messages, done: true };
      }
      try {
        at = await this.step(user, node, { vars, fill, next, messages });
      } catch (e) {
        if (e instanceof Asked) return { messages, ask: e.ask, state: sign(node.id, vars), done: false };
        if (!(e instanceof HttpException) && !(e instanceof ZodError)) this.logger.error(`Topic ${topic.id} block ${node.id} failed`, e instanceof Error ? e.stack : String(e));
        messages.push({ text: `That didn’t work: ${reason(e)}`, failed: true });
        return { messages, done: true };
      }
    }
    if (at) messages.push({ text: 'This topic went round in a loop, so it stopped. Tell an admin.', failed: true });
    return { messages, done: true };
  }

  /** Does one block; returns the next block's id, or throws Asked to wait for an answer. */
  private async step(
    user: User,
    node: TopicFlow['nodes'][number],
    { vars, fill, next, messages }: { vars: Record<string, string>; fill: (t: unknown) => string; next: (from: string, handle?: string) => string | undefined; messages: TopicMessage[] },
  ): Promise<string | undefined> {
    switch (node.type) {
      case 'message': {
        messages.push({ text: fill(NODE_DATA.message.parse(node.data).text) });
        return next(node.id);
      }
      case 'ask': {
        const d = NODE_DATA.ask.parse(node.data);
        throw new Asked({ question: fill(d.question), choices: d.choices });
      }
      case 'condition': {
        const d = NODE_DATA.condition.parse(node.data);
        const have = (vars[d.variable] ?? '').trim().toLowerCase();
        const want = fill(d.value).trim().toLowerCase();
        const yes =
          d.operator === 'equals' ? have === want : d.operator === 'contains' ? have.includes(want) : d.operator === 'is_empty' ? !have : !!have;
        return next(node.id, yes ? 'yes' : 'no');
      }
      case 'search_articles': {
        const q = fill(NODE_DATA.search_articles.parse(node.data).query).slice(0, 200);
        const rows = q.trim() ? await this.kb.list(user, { q, limit: 3 }) : [];
        messages.push(
          rows.length
            ? { text: 'These might help:', links: rows.map((a) => ({ kind: 'article' as const, ref: a.slug, label: a.title })) }
            : { text: 'I found no help article for that.' },
        );
        return next(node.id);
      }
      case 'create_incident': {
        const d = NODE_DATA.create_incident.parse(node.data);
        const input = createTicketSchema.parse({ type: 'incident', title: fill(d.title).slice(0, 200), description: fill(d.description), ...(d.priority && { priority: d.priority }) });
        const t = await this.tickets.create(user, input);
        vars[d.variable] = t.number;
        messages.push({ text: `Raised ${t.number}.`, links: [{ kind: 'ticket', ref: t.number, label: `${t.number} ${t.title}` }] });
        return next(node.id);
      }
      case 'create_request': {
        const d = NODE_DATA.create_request.parse(node.data);
        const input = createTicketSchema.parse({
          type: 'service_request',
          catalogItemId: d.catalogItemId,
          title: (fill(d.title) || 'Request').slice(0, 200),
          description: fill(d.description),
        });
        const t = await this.tickets.create(user, input);
        vars[d.variable] = t.number;
        messages.push({ text: `Requested: ${t.number}.`, links: [{ kind: 'ticket', ref: t.number, label: `${t.number} ${t.title}` }] });
        return next(node.id);
      }
      case 'update_ticket': {
        const d = NODE_DATA.update_ticket.parse(node.data);
        const ref = ticketRefSchema.parse(fill(d.ref).trim().toUpperCase());
        if (d.action === 'comment') await this.comments.create(user, ref, { body: fill(d.value), internal: false }, []);
        if (d.action === 'status') await this.tickets.transition(user, ref, { to: d.value as never, note: fill(d.note) || undefined });
        if (d.action === 'priority') await this.tickets.update(user, ref, { priority: d.value as never });
        const done = d.action === 'comment' ? 'Added your message to' : d.action === 'status' ? 'Updated the status of' : 'Changed the priority of';
        messages.push({ text: `${done} ${ref}.`, links: [{ kind: 'ticket', ref, label: ref }] });
        return next(node.id);
      }
      case 'create_article': {
        const d = NODE_DATA.create_article.parse(node.data);
        if (!this.access.can(user, 'knowledge', 'create')) throw new ForbiddenException('your access doesn’t include writing articles');
        const input = createArticleSchema.parse({ title: fill(d.title), body: fill(d.body), status: 'draft' });
        const a = await this.kb.create(user, input);
        vars[d.variable] = a.slug;
        messages.push({ text: 'Saved a draft article.', links: [{ kind: 'article', ref: a.slug, label: a.title }] });
        return next(node.id);
      }
      case 'end': {
        const text = fill(NODE_DATA.end.parse(node.data).text);
        if (text) messages.push({ text });
        return undefined;
      }
      default:
        return next(node.id);
    }
  }
}

/** Thrown by an Ask block to pause the run until the person answers. */
class Asked extends Error {
  constructor(readonly ask: { question: string; choices: string[] }) {
    super('asked');
  }
}

/** A plain-words reason for a failed block, from the service or the input check that refused it. */
function reason(e: unknown): string {
  if (e instanceof ZodError) return e.issues[0]?.message ?? 'some details were missing';
  if (e instanceof HttpException) {
    const body = e.getResponse();
    const message = typeof body === 'object' && body && 'message' in body ? (body as { message: unknown }).message : e.message;
    return (Array.isArray(message) ? message.join('; ') : String(message)).replace(/\.$/, '') + '.';
  }
  return 'something went wrong.';
}
