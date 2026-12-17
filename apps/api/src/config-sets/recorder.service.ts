import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import {
  aclRules,
  configCurrent,
  configSetEntries,
  configSets,
  instance,
  users,
} from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import {
  ADAPTERS,
  hashOf,
  type ConfigTable,
  type Snapshot,
  type Tx,
} from './adapters.js';

/**
 * Records setup changes into the person's current config set (or the workspace's Default set),
 * one entry per record at its latest state. Every service that writes a setup table calls it, in
 * the same transaction as its write; config-sets.recording.spec.ts fails when one doesn't.
 */
@Injectable()
export class ConfigRecorder {
  private readonly logger = new Logger(ConfigRecorder.name);
  private instanceId?: string;

  constructor(@InjectDrizzle() private readonly db: Db) {}

  /** This instance's id, made the first time it's asked for. */
  async instance(): Promise<string> {
    if (this.instanceId) return this.instanceId;
    let [row] = await this.db
      .select({ id: instance.id })
      .from(instance)
      .limit(1);
    if (!row)
      [row] = await this.db
        .insert(instance)
        .values({})
        .returning({ id: instance.id });
    return (this.instanceId = row.id);
  }

  /** The set this person's changes go to: their current set while it's in progress, else Default. */
  async currentSet(
    actorId: string,
    tx: Tx = this.db,
  ): Promise<{ id: string; name: string; isDefault: boolean }> {
    const [current] = await tx
      .select({
        id: configSets.id,
        name: configSets.name,
        isDefault: configSets.isDefault,
      })
      .from(configCurrent)
      .innerJoin(configSets, eq(configSets.id, configCurrent.setId))
      .where(
        and(
          eq(configCurrent.userId, actorId),
          eq(configSets.state, 'in_progress'),
          inOrg(configSets.orgId),
        ),
      );
    if (current) return current;
    const pick = () =>
      tx
        .select({
          id: configSets.id,
          name: configSets.name,
          isDefault: configSets.isDefault,
        })
        .from(configSets)
        .where(and(inOrg(configSets.orgId), eq(configSets.isDefault, true)));
    const [found] = await pick();
    if (found) return found;
    await tx
      .insert(configSets)
      .values({
        orgId: orgId(),
        name: 'Default',
        description: 'Setup changes made with no config set chosen.',
        isDefault: true,
      })
      .onConflictDoNothing();
    return (await pick())[0];
  }

  /** Records a setup record as it is now. Call it after the write, inside the same transaction. */
  async record(
    actorId: string,
    table: ConfigTable,
    rowId: string,
    tx: Tx = this.db,
  ) {
    const snap = await ADAPTERS[table].snapshot(tx, rowId);
    if (!snap || (await this.builtInRule(tx, table, rowId))) return;
    await this.write(actorId, table, rowId, 'upsert', snap, tx);
  }

  /** Takes what a delete needs to record: call it before the delete. */
  before(table: ConfigTable, rowId: string, tx: Tx = this.db) {
    return ADAPTERS[table].snapshot(tx, rowId);
  }

  /** Records a delete, with the snapshot `before` took. */
  async recordDelete(
    actorId: string,
    table: ConfigTable,
    rowId: string,
    snap: Snapshot | null,
    tx: Tx = this.db,
  ) {
    if (!snap || (table === 'acl_rules' && snap.data.locked)) return;
    await this.write(actorId, table, rowId, 'delete', snap, tx);
  }

  /** Built-in access rules are the same everywhere and never move. */
  private async builtInRule(tx: Tx, table: ConfigTable, rowId: string) {
    if (table !== 'acl_rules') return false;
    const [r] = await tx
      .select({ locked: aclRules.locked })
      .from(aclRules)
      .where(eq(aclRules.id, rowId));
    return !!r?.locked;
  }

  private async write(
    actorId: string,
    table: ConfigTable,
    rowId: string,
    op: 'upsert' | 'delete',
    snap: Snapshot,
    tx: Tx,
  ) {
    const set = await this.currentSet(actorId, tx);
    const [actor] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, actorId));
    const data = op === 'delete' ? null : snap.data;
    const values = {
      op,
      name: snap.name,
      key: snap.key,
      data,
      hash: hashOf(data),
      actorName: actor?.name ?? '',
      updatedAt: new Date(),
    };
    await tx
      .insert(configSetEntries)
      .values({ setId: set.id, table, rowId, ...values })
      .onConflictDoUpdate({
        target: [
          configSetEntries.setId,
          configSetEntries.table,
          configSetEntries.rowId,
        ],
        set: values,
      });
    await tx
      .update(configSets)
      .set({ updatedAt: new Date() })
      .where(eq(configSets.id, set.id));
    this.logger.debug(`Recorded ${op} of ${table} ${rowId} in ${set.name}`);
  }
}
