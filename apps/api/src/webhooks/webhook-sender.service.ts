import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, exists, isNull, lt, or, sql } from 'drizzle-orm';
import { appUrl } from '../assistant/links.js';
import { decryptSecret } from '../assistant/secrets.js';
import type { Db } from '../database/db.js';
import { auditLog, users, webhookDeliveries, webhooks } from '../database/schema.js';
import { RuleRecords } from '../notification-rules/rule-records.service.js';
import { RULE_TABLE_INFO } from '../notification-rules/rule-tables.js';
import { withOrg } from '../tenancy/tenant.js';
import { WebhookClient } from './webhook.client.js';

type Hook = typeof webhooks.$inferSelect;
type Delivery = typeof webhookDeliveries.$inferSelect;
/** How long to leave a failing receiver, by failures in a row. */
const WAITS_MIN = [1, 5, 30, 120];
/** One message is tried this often before the next has its turn. */
const TRIES = 5;
/** A receiver that took nothing for this long is switched off. */
const GIVE_UP_DAYS = 3;
const KEEP_DAYS = 30;
/** The rest wait for the next round, seconds later. */
const MOST_AT_ONCE = 50;

/** Sends what the trigger on audit_log put in line, oldest first for each webhook, several webhooks side by side. */
@Injectable()
export class WebhookSender {
  private readonly logger = new Logger(WebhookSender.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly records: RuleRecords,
    private readonly client: WebhookClient,
  ) {}

  async run() {
    await this.db.delete(webhookDeliveries).where(lt(webhookDeliveries.createdAt, sql`now() - make_interval(days => ${KEEP_DAYS})`));
    const due = await this.db
      .select()
      .from(webhooks)
      .where(
        and(
          eq(webhooks.active, true),
          or(isNull(webhooks.retryAt), lt(webhooks.retryAt, sql`now()`)),
          exists(
            this.db
              .select({ one: sql`1` })
              .from(webhookDeliveries)
              .where(and(eq(webhookDeliveries.webhookId, webhooks.id), eq(webhookDeliveries.state, 'waiting'))),
          ),
        ),
      )
      .limit(20);
    const sent = await Promise.all(
      due.map((hook) =>
        withOrg(hook.orgId, () => this.drain(hook)).catch((e: unknown) => {
          this.logger.error(`Webhook ${hook.id} stopped`, e instanceof Error ? e.stack : String(e));
          return 0;
        }),
      ),
    );
    return { webhooks: due.length, sent: sent.reduce((a, b) => a + b, 0) };
  }

  /** Another round, or another server, must not send the same messages meanwhile: it's held by retryAt. */
  private async drain(hook: Hook) {
    const [held] = await this.db
      .update(webhooks)
      .set({ retryAt: sql`now() + interval '10 minutes'`, updatedAt: sql`${webhooks.updatedAt}` })
      .where(and(eq(webhooks.id, hook.id), or(isNull(webhooks.retryAt), lt(webhooks.retryAt, sql`now()`))))
      .returning({ id: webhooks.id });
    if (!held) return 0;
    const waiting = await this.db
      .select()
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.webhookId, hook.id), eq(webhookDeliveries.state, 'waiting')))
      .orderBy(asc(webhookDeliveries.id))
      .limit(MOST_AT_ONCE);
    let sent = 0;
    let failures = hook.failures;
    for (const d of waiting) {
      const told = await this.message(hook, d);
      if ('skip' in told) {
        await this.finish(d, 'failed', told.skip);
        continue;
      }
      const result = await this.client.send({ url: hook.url, secret: decryptSecret(hook.secretEncrypted), body: told.body, headers: { 'x-flowdesk-event': told.event, 'x-flowdesk-delivery': String(d.id) } });
      if (result.ok) {
        failures = 0;
        sent++;
        await this.finish(d, 'sent', null);
        await this.db.update(webhooks).set({ failures: 0, failingSince: null, lastError: null, lastSentAt: sql`now()`, updatedAt: sql`${webhooks.updatedAt}` }).where(eq(webhooks.id, hook.id));
        continue;
      }
      failures++;
      const over = !result.again || d.attempts + 1 >= TRIES;
      await this.finish(d, over ? 'failed' : 'waiting', result.error);
      const wait = WAITS_MIN[Math.min(failures, WAITS_MIN.length) - 1];
      const [now] = await this.db
        .update(webhooks)
        .set({
          failures,
          failingSince: sql`coalesce(${webhooks.failingSince}, now())`,
          // One it refused needn't hold up the next.
          ...(result.again && { retryAt: sql`now() + make_interval(mins => ${wait})` }),
          lastError: result.error,
          active: sql`coalesce(${webhooks.failingSince}, now()) > now() - make_interval(days => ${GIVE_UP_DAYS})`,
          updatedAt: sql`${webhooks.updatedAt}`,
        })
        .where(eq(webhooks.id, hook.id))
        .returning({ active: webhooks.active });
      if (!now?.active) {
        this.logger.warn(`Webhook ${hook.id} switched off: nothing got through for ${GIVE_UP_DAYS} days`);
        await this.db
          .update(webhookDeliveries)
          .set({ state: 'failed', error: 'The webhook was switched off', doneAt: sql`now()` })
          .where(and(eq(webhookDeliveries.webhookId, hook.id), eq(webhookDeliveries.state, 'waiting')));
        return sent;
      }
      if (result.again) return sent;
    }
    await this.db.update(webhooks).set({ retryAt: null, updatedAt: sql`${webhooks.updatedAt}` }).where(eq(webhooks.id, hook.id));
    return sent;
  }

  private finish(d: Delivery, state: Delivery['state'], error: string | null) {
    return this.db
      .update(webhookDeliveries)
      .set({ state, error, attempts: d.attempts + 1, ...(state !== 'waiting' && { doneAt: sql`now()` }) })
      .where(eq(webhookDeliveries.id, d.id));
  }

  /** What's said about one change, from the history and the record as they are now, so erased details stay erased. */
  private async message(hook: Hook, d: Delivery): Promise<{ skip: string } | { event: string; body: string }> {
    const [entry] = await this.db
      .select({ recordId: auditLog.entityId, action: auditLog.action, changes: auditLog.changes, at: auditLog.createdAt, by: users.name })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(and(eq(auditLog.id, d.auditId), eq(auditLog.orgId, hook.orgId)));
    if (!entry) return { skip: 'The change is no longer in the history' };
    const info = RULE_TABLE_INFO[d.table];
    let record;
    try {
      [record] = await this.records.load(d.table, and(await this.records.matching(d.table, ''), eq(info.id, entry.recordId))!, 1);
    } catch (e) {
      if (e instanceof HttpException) return { skip: e.message };
      throw e;
    }
    if (!record) return { skip: 'The record is gone' };
    const event = `${d.table}.${d.event}`;
    const body = {
      id: d.id,
      event,
      at: entry.at.toISOString(),
      workspace: hook.orgId,
      record: { id: record.id, ref: record.ref, ...record.words, url: `${appUrl()}/${info.path}/${encodeURIComponent(record.ref)}` },
      action: entry.action,
      changes: entry.changes ?? {},
      by: entry.by ?? null,
    };
    return { event, body: JSON.stringify(body) };
  }
}
