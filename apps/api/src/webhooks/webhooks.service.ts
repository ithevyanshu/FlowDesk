import { randomBytes } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, ne, sql } from 'drizzle-orm';
import { decryptSecret, encryptSecret } from '../assistant/secrets.js';
import type { Db } from '../database/db.js';
import { auditLog, webhookDeliveries, webhooks } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { WebhookClient } from './webhook.client.js';
import type { WebhookDto } from './webhooks.schemas.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
const MOST = 20;
const KEYS = ['name', 'url', 'tables', 'events', 'active'] as const;
const newSecret = () => `whsec_${randomBytes(32).toString('base64url')}`;

/** The addresses admins want told about changes. The signing secret is shown once, when it's made. */
@Injectable()
export class WebhooksService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly client: WebhookClient,
  ) {}

  async list() {
    const rows = await this.db.select().from(webhooks).where(inOrg(webhooks.orgId)).orderBy(asc(webhooks.name));
    return rows.map(shown);
  }

  async get(id: string) {
    const row = await this.row(this.db, id);
    const [[{ waiting }], deliveries] = await Promise.all([
      this.db
        .select({ waiting: count() })
        .from(webhookDeliveries)
        .where(and(eq(webhookDeliveries.webhookId, id), eq(webhookDeliveries.state, 'waiting'))),
      this.db
        .select({ id: webhookDeliveries.id, table: webhookDeliveries.table, event: webhookDeliveries.event, state: webhookDeliveries.state, attempts: webhookDeliveries.attempts, error: webhookDeliveries.error, createdAt: webhookDeliveries.createdAt })
        .from(webhookDeliveries)
        .where(and(inOrg(webhookDeliveries.orgId), eq(webhookDeliveries.webhookId, id)))
        .orderBy(desc(webhookDeliveries.id))
        .limit(30),
    ]);
    return { ...shown(row), waiting, deliveries };
  }

  async create(actorId: string, input: WebhookDto) {
    const secret = newSecret();
    const secretEncrypted = encryptSecret(secret);
    const id = await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const [{ n }] = await tx.select({ n: count() }).from(webhooks).where(inOrg(webhooks.orgId));
      if (n >= MOST) throw new ConflictException(`There can be ${MOST} webhooks. Delete one first`);
      await this.checkName(tx, input.name);
      const [row] = await tx.insert(webhooks).values({ ...input, orgId: orgId(), secretEncrypted }).returning({ id: webhooks.id });
      await this.audit(tx, row.id, actorId, 'created', { name: { from: null, to: input.name }, url: { from: null, to: hostIn(input.url) } });
      return row.id;
    });
    return { ...(await this.get(id)), secret };
  }

  async update(actorId: string, id: string, input: Partial<WebhookDto>) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx);
      const before = await this.row(tx, id);
      const after = { ...before, ...input };
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const said = (key: (typeof KEYS)[number], value: unknown) => (key === 'url' ? hostIn(String(value)) : value);
      for (const key of KEYS) if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changes[key] = { from: said(key, before[key]), to: said(key, after[key]) };
      if (!Object.keys(changes).length) return;
      if (changes.name) await this.checkName(tx, after.name, id);
      await tx
        .update(webhooks)
        .set({ ...input, failures: 0, failingSince: null, retryAt: null, lastError: null })
        .where(eq(webhooks.id, id));
      await this.audit(tx, id, actorId, 'updated', changes);
    });
    return this.get(id);
  }

  async renewSecret(actorId: string, id: string) {
    const secret = newSecret();
    await this.db.transaction(async (tx) => {
      await this.row(tx, id);
      await tx
        .update(webhooks)
        .set({ secretEncrypted: encryptSecret(secret) })
        .where(eq(webhooks.id, id));
      await this.audit(tx, id, actorId, 'secret_renewed', {});
    });
    return { secret };
  }

  async remove(actorId: string, id: string) {
    await this.db.transaction(async (tx) => {
      const row = await this.row(tx, id);
      await tx.delete(webhooks).where(eq(webhooks.id, id));
      await this.audit(tx, id, actorId, 'deleted', { name: { from: row.name, to: null } });
    });
  }

  /** Sends a made-up message now and says how it went. */
  async test(id: string) {
    const row = await this.row(this.db, id);
    const body = JSON.stringify({ id: 0, event: 'test', at: new Date().toISOString(), workspace: row.orgId, message: 'A test from FlowDesk' });
    return this.client.send({ url: row.url, secret: decryptSecret(row.secretEncrypted), body, headers: { 'x-flowdesk-event': 'test', 'x-flowdesk-delivery': '0' } });
  }

  /** Puts a failed message back in line. */
  async again(id: string, delivery: number) {
    await this.row(this.db, id);
    const back = await this.db
      .update(webhookDeliveries)
      .set({ state: 'waiting', attempts: 0, error: null, doneAt: null })
      .where(and(eq(webhookDeliveries.webhookId, id), eq(webhookDeliveries.id, delivery), eq(webhookDeliveries.state, 'failed')))
      .returning({ id: webhookDeliveries.id });
    if (!back.length) throw new NotFoundException('No failed message with that number');
    await this.db.update(webhooks).set({ retryAt: null }).where(eq(webhooks.id, id));
    return this.get(id);
  }

  private lock(tx: Tx) {
    return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`webhooks:${orgId()}`}, 0))`);
  }

  private async row(tx: Pick<Db, 'select'>, id: string) {
    const [row] = await tx
      .select()
      .from(webhooks)
      .where(and(inOrg(webhooks.orgId), eq(webhooks.id, id)));
    if (!row) throw new NotFoundException('No such webhook');
    return row;
  }

  private async checkName(tx: Tx, name: string, not?: string) {
    const [same] = await tx
      .select({ id: webhooks.id })
      .from(webhooks)
      .where(and(inOrg(webhooks.orgId), sql`lower(${webhooks.name}) = lower(${name})`, not ? ne(webhooks.id, not) : undefined));
    if (same) throw new ConflictException(`There’s a webhook called ${name} already`);
  }

  private audit(tx: Tx, entityId: string, actorId: string, action: string, changes: Record<string, { from: unknown; to: unknown }>) {
    return tx.insert(auditLog).values({ orgId: orgId(), entityType: 'webhook', entityId, actorId, action, changes });
  }
}

/** Addresses often hold a key of the receiver's own: the history names the server only. */
const hostIn = (url: string) => new URL(url).host;
const shown = ({ secretEncrypted: _, orgId: _o, ...row }: typeof webhooks.$inferSelect) => row;
