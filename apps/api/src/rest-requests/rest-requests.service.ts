import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, countDistinct, desc, eq, max, ne, sql } from 'drizzle-orm';
import { decryptSecret, encryptSecret } from '../assistant/secrets.js';
import type { Db } from '../database/db.js';
import { auditLog, notificationRules, restCalls, restMethods, restRequests, users } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { build, CannotBuild, withoutSecret, wordsIn, type Outgoing } from './build.js';
import { RestClient, type Outcome } from './rest.client.js';
import type { RestMethodDto, RestRequestDto } from './rest-requests.schemas.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Changes = Record<string, { from: unknown; to: unknown }>;
type Request = typeof restRequests.$inferSelect;
type Method = typeof restMethods.$inferSelect;
const MOST = 50;
const MOST_METHODS = 40;

/** Other systems' APIs that admins set up, and the calls to them. Passwords and keys go in and never come out. */
@Injectable()
export class RestRequestsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly client: RestClient,
  ) {}

  async list() {
    const [rows, counted] = await Promise.all([
      this.db
        .select()
        .from(restRequests)
        .where(inOrg(restRequests.orgId))
        .orderBy(asc(sql`lower(${restRequests.name})`)),
      this.db
        .select({ requestId: restMethods.requestId, methods: countDistinct(restMethods.id), lastSentAt: max(restCalls.createdAt) })
        .from(restMethods)
        .leftJoin(restCalls, eq(restCalls.methodId, restMethods.id))
        .where(inOrg(restMethods.orgId))
        .groupBy(restMethods.requestId),
    ]);
    const of = new Map(counted.map((c) => [c.requestId, c]));
    return rows.map((r) => ({ ...shown(r), methods: of.get(r.id)?.methods ?? 0, lastSentAt: of.get(r.id)?.lastSentAt ?? null }));
  }

  /** Every method with the words it needs, to choose from in a rule. */
  async choices() {
    const rows = await this.db
      .select({ method: restMethods, request: restRequests.name })
      .from(restMethods)
      .innerJoin(restRequests, eq(restRequests.id, restMethods.requestId))
      .where(inOrg(restMethods.orgId))
      .orderBy(asc(sql`lower(${restRequests.name})`), asc(sql`lower(${restMethods.name})`));
    return rows.map(({ method: m, request }) => ({ id: m.id, name: m.name, method: m.method, request, words: wordsIn(m) }));
  }

  async get(id: string) {
    const request = await this.request(this.db, id);
    const methods = await this.db
      .select()
      .from(restMethods)
      .where(and(inOrg(restMethods.orgId), eq(restMethods.requestId, id)))
      .orderBy(asc(sql`lower(${restMethods.name})`));
    const calls = await this.db
      .select({
        id: restCalls.id,
        method: restMethods.name,
        methodId: restMethods.id,
        by: users.name,
        rule: notificationRules.name,
        ruleId: restCalls.ruleId,
        record: restCalls.record,
        state: restCalls.state,
        status: restCalls.status,
        ms: restCalls.ms,
        error: restCalls.error,
        createdAt: restCalls.createdAt,
      })
      .from(restCalls)
      .innerJoin(restMethods, eq(restMethods.id, restCalls.methodId))
      .leftJoin(users, eq(users.id, restCalls.userId))
      .leftJoin(notificationRules, eq(notificationRules.id, restCalls.ruleId))
      .where(and(inOrg(restCalls.orgId), eq(restMethods.requestId, id)))
      .orderBy(desc(restCalls.id))
      .limit(30);
    return { ...shown(request), methods: methods.map((m) => ({ ...withoutOrg(m), words: wordsIn(m) })), calls };
  }

  // ---------------------------------------------------------------- setting up

  async create(actorId: string, { secret, ...input }: RestRequestDto) {
    if (input.auth !== 'none' && !secret) throw new BadRequestException(NEEDS_SECRET);
    const id = await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const [{ n }] = await tx.select({ n: count() }).from(restRequests).where(inOrg(restRequests.orgId));
      if (n >= MOST) throw new ConflictException(`There can be ${MOST} REST requests. Delete one first`);
      await this.checkName(tx, input.name);
      const [row] = await tx
        .insert(restRequests)
        .values({ ...tidy(input), orgId: orgId(), secretEncrypted: input.auth !== 'none' && secret ? encryptSecret(secret) : null })
        .returning({ id: restRequests.id });
      await this.audit(tx, row.id, actorId, 'created', { name: { from: null, to: input.name }, server: { from: null, to: new URL(input.url).host } });
      return row.id;
    });
    return this.get(id);
  }

  async update(actorId: string, id: string, { secret, ...given }: RestRequestDto) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const before = await this.request(tx, id);
      const input = tidy(given);
      const signsIn = input.auth !== 'none';
      // Pointed at another server, or sent another way, the old key could be read by whoever changed it.
      const moved = new URL(before.url).origin !== new URL(input.url).origin || before.auth !== input.auth || (input.auth === 'header' && before.authName !== input.authName);
      if (signsIn && !secret && (moved || !before.secretEncrypted)) throw new BadRequestException(before.secretEncrypted && before.auth !== 'none' ? 'Enter the password or key again: it goes to another place now, or another way' : NEEDS_SECRET);
      const changes: Changes = {};
      for (const key of ['name', 'description', 'auth', 'authName'] as const) if (before[key] !== input[key]) changes[key] = { from: before[key], to: input[key] };
      if (before.url !== input.url) changes.server = { from: new URL(before.url).host, to: new URL(input.url).host };
      // Which headers, not what's in them: one may hold a key.
      if (JSON.stringify(before.headers) !== JSON.stringify(input.headers)) changes.headers = { from: before.headers.map((h) => h.name), to: input.headers.map((h) => h.name) };
      if (signsIn && secret) changes.secret = { from: null, to: 'new' };
      if (!Object.keys(changes).length) return;
      if (changes.name) await this.checkName(tx, input.name, id);
      await tx
        .update(restRequests)
        .set({ ...input, ...(signsIn ? secret && { secretEncrypted: encryptSecret(secret) } : { secretEncrypted: null }) })
        .where(eq(restRequests.id, id));
      await this.audit(tx, id, actorId, 'updated', changes);
    });
    return this.get(id);
  }

  async remove(actorId: string, id: string) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const row = await this.request(tx, id);
      const methods = await tx.select({ id: restMethods.id }).from(restMethods).where(eq(restMethods.requestId, id));
      for (const m of methods) await this.checkUnused(tx, m.id);
      await tx.delete(restRequests).where(eq(restRequests.id, id));
      await this.audit(tx, id, actorId, 'deleted', { name: { from: row.name, to: null } });
    });
  }

  async addMethod(actorId: string, requestId: string, input: RestMethodDto) {
    return this.db.transaction(async (tx) => {
      await this.lock(tx);
      await this.request(tx, requestId);
      const [{ n }] = await tx.select({ n: count() }).from(restMethods).where(eq(restMethods.requestId, requestId));
      if (n >= MOST_METHODS) throw new ConflictException(`A REST request can have ${MOST_METHODS} methods. Delete one first`);
      await this.checkMethodName(tx, requestId, input.name);
      const [row] = await tx.insert(restMethods).values({ ...input, orgId: orgId(), requestId }).returning();
      await this.audit(tx, requestId, actorId, 'method_added', { method: { from: null, to: `${input.method} ${input.name}` } });
      return { ...withoutOrg(row), words: wordsIn(row) };
    });
  }

  async updateMethod(actorId: string, requestId: string, id: string, input: RestMethodDto) {
    return this.db.transaction(async (tx) => {
      await this.lock(tx);
      const { method: before } = await this.method(tx, requestId, id);
      const keys = (Object.keys(input) as (keyof RestMethodDto)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(input[k]));
      if (!keys.length) return { ...withoutOrg(before), words: wordsIn(before) };
      if (before.name !== input.name) await this.checkMethodName(tx, requestId, input.name, id);
      const [row] = await tx.update(restMethods).set(input).where(eq(restMethods.id, id)).returning();
      await this.audit(tx, requestId, actorId, 'method_changed', { method: { from: `${before.method} ${before.name}`, to: `${input.method} ${input.name}` }, parts: { from: null, to: keys } });
      return { ...withoutOrg(row), words: wordsIn(row) };
    });
  }

  async removeMethod(actorId: string, requestId: string, id: string) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const { method } = await this.method(tx, requestId, id);
      await this.checkUnused(tx, id);
      await tx.delete(restMethods).where(eq(restMethods.id, id));
      await this.audit(tx, requestId, actorId, 'method_removed', { method: { from: `${method.method} ${method.name}`, to: null } });
    });
  }

  // ---------------------------------------------------------------- sending

  /** Sends one now and gives back the whole answer, for the admin who asked. */
  async send(userId: string, requestId: string, id: string, values: Record<string, string>) {
    const { request, method } = await this.method(this.db, requestId, id);
    const { sent, outcome } = await this.call(request, method, values);
    await this.db.insert(restCalls).values({ orgId: orgId(), methodId: id, userId, ...how(outcome) });
    return { sent, ...outcome };
  }

  /** Makes the call. `sent` is where it went, without what signs in. */
  async call(request: Request, method: Method, values: Record<string, string>): Promise<{ sent: { method: string; url: string } | null; outcome: Outcome }> {
    const secret = request.secretEncrypted ? decryptSecret(request.secretEncrypted) : null;
    const clean = (text: string) => withoutSecret(text, request, secret);
    let out: Outgoing;
    try {
      out = build(request, method, secret, values);
    } catch (e) {
      if (e instanceof CannotBuild) return { sent: null, outcome: { ok: false, error: e.message, ms: 0 } };
      throw e;
    }
    const outcome = await this.client.send(out);
    if (outcome.ok) {
      const { answer } = outcome;
      answer.body = answer.body === null ? null : clean(answer.body);
      answer.statusText = clean(answer.statusText);
      answer.headers = answer.headers.map((h) => ({ name: h.name, value: clean(h.value) }));
    }
    return { sent: { method: out.method, url: clean(out.url.href) }, outcome };
  }

  // ---------------------------------------------------------------- checks

  private lock(tx: Tx) {
    return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`rest-requests:${orgId()}`}, 0))`);
  }

  private async request(tx: Pick<Db, 'select'>, id: string) {
    const [row] = await tx
      .select()
      .from(restRequests)
      .where(and(inOrg(restRequests.orgId), eq(restRequests.id, id)));
    if (!row) throw new NotFoundException('No such REST request');
    return row;
  }

  private async method(tx: Pick<Db, 'select'>, requestId: string, id: string) {
    const [row] = await tx
      .select({ request: restRequests, method: restMethods })
      .from(restMethods)
      .innerJoin(restRequests, eq(restRequests.id, restMethods.requestId))
      .where(and(inOrg(restMethods.orgId), eq(restMethods.requestId, requestId), eq(restMethods.id, id)));
    if (!row) throw new NotFoundException('No such method');
    return row;
  }

  private async checkName(tx: Tx, name: string, not?: string) {
    const [same] = await tx
      .select({ id: restRequests.id })
      .from(restRequests)
      .where(and(inOrg(restRequests.orgId), sql`lower(${restRequests.name}) = lower(${name})`, not ? ne(restRequests.id, not) : undefined));
    if (same) throw new ConflictException(`There’s a REST request called ${name} already`);
  }

  private async checkMethodName(tx: Tx, requestId: string, name: string, not?: string) {
    const [same] = await tx
      .select({ id: restMethods.id })
      .from(restMethods)
      .where(and(eq(restMethods.requestId, requestId), sql`lower(${restMethods.name}) = lower(${name})`, not ? ne(restMethods.id, not) : undefined));
    if (same) throw new ConflictException(`It has a method called ${name} already`);
  }

  private async checkUnused(tx: Tx, methodId: string) {
    const [rule] = await tx
      .select({ name: notificationRules.name })
      .from(notificationRules)
      .where(and(inOrg(notificationRules.orgId), sql`${notificationRules.actions} -> 'request' ->> 'methodId' = ${methodId}`))
      .limit(1);
    if (rule) throw new ConflictException(`The automation rule “${rule.name}” sends it. Change that rule first`);
  }

  private audit(tx: Tx, entityId: string, actorId: string, action: string, changes: Changes) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'rest_request', entityId, actorId, action, changes });
  }
}

/** For its line in the list of calls. An answer that says no is an answer, and not a success. */
export const how = (outcome: Outcome) =>
  outcome.ok
    ? { state: outcome.answer.status < 400 ? ('answered' as const) : ('failed' as const), status: outcome.answer.status, ms: outcome.answer.ms, error: null }
    : { state: 'failed' as const, status: null, ms: outcome.ms, error: outcome.error.slice(0, 500) };

const NEEDS_SECRET = 'Enter the password, token or key it signs in with';
const tidy = (input: Omit<RestRequestDto, 'secret'>) => ({ ...input, authName: input.auth === 'basic' || input.auth === 'header' ? input.authName : '' });
const withoutOrg = ({ orgId: _, ...row }: Method) => row;
const shown = ({ secretEncrypted, orgId: _, ...row }: Request) => ({ ...row, hasSecret: !!secretEncrypted });
