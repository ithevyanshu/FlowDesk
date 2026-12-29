import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { MAX_CLONE_BYTES } from '../cloning/clone-file.js';
import { CloneService } from '../cloning/clone.service.js';
import { ConfigSetsService } from '../config-sets/config-sets.service.js';
import { transferKey } from '../config-sets/file.js';
import { ConfigRecorder } from '../config-sets/recorder.service.js';
import type { Db } from '../database/db.js';
import { auditLog, configSetEntries, configSets, organisations, pullKeys, users } from '../database/schema.js';
import { inOrg, orgId, withOrg } from '../tenancy/tenant.js';
import { matches, newPullKey, parsePullKey } from './pull-key.js';
import type { CreateKeyDto, PullableSet, PullInfo } from './connections.schemas.js';

type Key = typeof pullKeys.$inferSelect & { workspace: string };

const MAX_KEYS = 20;
/** Making a clone is heavy, so a key starts one at most this often. */
const CLONE_EVERY_MS = 30_000;

/** The side that's pulled from: the keys, and what they open. */
@Injectable()
export class PullKeysService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly clones: CloneService,
    private readonly sets: ConfigSetsService,
    private readonly recorder: ConfigRecorder,
  ) {}

  list() {
    return this.db
      .select({
        id: pullKeys.id,
        name: pullKeys.name,
        kind: pullKeys.kind,
        maskText: pullKeys.maskText,
        createdBy: users.name,
        createdAt: pullKeys.createdAt,
        expiresAt: pullKeys.expiresAt,
        lastUsedAt: pullKeys.lastUsedAt,
      })
      .from(pullKeys)
      .innerJoin(users, eq(users.id, pullKeys.createdById))
      .where(inOrg(pullKeys.orgId))
      .orderBy(desc(pullKeys.createdAt));
  }

  /** The whole key is in this answer only; the database keeps its hash. */
  async create(actorId: string, input: CreateKeyDto) {
    if (input.kind === 'move' && !transferKey())
      throw new BadRequestException('Moving a workspace carries everyone’s passwords, so it must be encrypted: set TRANSFER_KEY on both instances first.');
    const [{ n }] = await this.db.select({ n: count() }).from(pullKeys).where(inOrg(pullKeys.orgId));
    if (n >= MAX_KEYS) throw new ConflictException('Remove a key you no longer need first');
    const id = randomUUID();
    const { key, hash } = newPullKey(id);
    const expiresAt = new Date(Date.now() + input.hours * 3_600_000);
    const maskText = input.kind === 'test' && input.maskText;
    await this.db.transaction(async (tx) => {
      await tx.insert(pullKeys).values({ id, orgId: orgId(), name: input.name, hash, kind: input.kind, maskText, createdById: actorId, expiresAt });
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'organisation', entityId: orgId(), actorId, action: 'pull_key_created', changes: { pullKey: { from: null, to: `${input.name} (${input.kind})` } } });
    });
    return { id, key, expiresAt };
  }

  async remove(actorId: string, id: string) {
    await this.db.transaction(async (tx) => {
      const [gone] = await tx.delete(pullKeys).where(and(eq(pullKeys.id, id), inOrg(pullKeys.orgId))).returning({ name: pullKeys.name });
      if (!gone) throw new NotFoundException('No such key');
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'organisation', entityId: orgId(), actorId, action: 'pull_key_removed', changes: { pullKey: { from: gone.name, to: null } } });
    });
  }

  // ——— Used by the other FlowDesk, with nobody signed in ———

  async info(authorization: string | undefined): Promise<PullInfo> {
    const key = await this.open(authorization);
    return { instance: await this.recorder.instance(), workspace: key.workspace, kind: key.kind, maskText: key.maskText, expiresAt: key.expiresAt.toISOString() };
  }

  /** Complete sets made here: what an admin has reviewed and could export by hand. */
  async configSets(authorization: string | undefined): Promise<PullableSet[]> {
    const key = await this.open(authorization, ['config_sets']);
    const rows = await this.db
      .select({ id: configSets.id, name: configSets.name, description: configSets.description, completedAt: configSets.completedAt, entries: sql<number>`count(${configSetEntries.id})::int` })
      .from(configSets)
      .leftJoin(configSetEntries, eq(configSetEntries.setId, configSets.id))
      .where(and(eq(configSets.orgId, key.orgId), eq(configSets.state, 'complete'), isNull(configSets.sourceInstance)))
      .groupBy(configSets.id)
      .orderBy(desc(configSets.completedAt), asc(configSets.name))
      .limit(500);
    return rows.map((r) => ({ ...r, completedAt: r.completedAt?.toISOString() ?? null }));
  }

  async configSet(authorization: string | undefined, setId: string) {
    const key = await this.open(authorization, ['config_sets']);
    await this.db.update(pullKeys).set({ lastUsedAt: new Date() }).where(eq(pullKeys.id, key.id));
    return withOrg(key.orgId, async () => (await this.sets.export(key.createdById, setId, key.name)).file);
  }

  async clone(authorization: string | undefined) {
    const key = await this.open(authorization, ['test', 'move']);
    const [mine] = await this.db
      .update(pullKeys)
      .set({ lastUsedAt: new Date() })
      .where(and(eq(pullKeys.id, key.id), or(isNull(pullKeys.lastUsedAt), lt(pullKeys.lastUsedAt, new Date(Date.now() - CLONE_EVERY_MS)))))
      .returning({ id: pullKeys.id });
    if (!mine) throw new HttpException('This key was just used to pull a copy. Wait half a minute, then try again.', 429);
    const mode = key.kind === 'move' ? 'move' : 'test';
    const { bytes } = await withOrg(key.orgId, () => this.clones.export(key.createdById, key.orgId, { mode, maskText: key.maskText }, key.name));
    if (bytes.length > MAX_CLONE_BYTES) throw new ConflictException('The workspace is too big to pull');
    return bytes;
  }

  /** The key's row, or 401. The same answer whatever is wrong with it, so guesses learn nothing. */
  private async open(authorization: string | undefined, kinds?: Key['kind'][]): Promise<Key> {
    const parsed = parsePullKey(/^Bearer (.+)$/i.exec(authorization ?? '')?.[1] ?? '');
    const [row] = parsed
      ? await this.db
          .select({ key: pullKeys, workspace: organisations.name })
          .from(pullKeys)
          .innerJoin(organisations, eq(organisations.id, pullKeys.orgId))
          // Whoever made it must still be an admin here: a key can't outlast its maker's access.
          .innerJoin(users, and(eq(users.id, pullKeys.createdById), eq(users.orgId, pullKeys.orgId), eq(users.active, true), sql`'admin' = any(${users.roles})`))
          .where(and(eq(pullKeys.id, parsed.id), gt(pullKeys.expiresAt, new Date())))
      : [];
    if (!parsed || !row || !matches(parsed.secret, row.key.hash)) throw new UnauthorizedException('The key doesn’t work: it’s mistyped, expired or was removed. Ask for a new one.');
    if (kinds && !kinds.includes(row.key.kind)) throw new ConflictException('This key was made for something else');
    return { ...row.key, workspace: row.workspace };
  }
}
