import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, desc, eq } from 'drizzle-orm';
import type { z } from 'zod';
import { decryptSecret, encryptSecret } from '../assistant/secrets.js';
import { MAX_CLONE_BYTES } from '../cloning/clone-file.js';
import { CloneService } from '../cloning/clone.service.js';
import { CloneRefreshService } from '../cloning/refresh.service.js';
import { ConfigSetsService } from '../config-sets/config-sets.service.js';
import { ConfigRecorder } from '../config-sets/recorder.service.js';
import type { Db } from '../database/db.js';
import { auditLog, configSets, connections, users, type PullKind } from '../database/schema.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { pullableSetsSchema, pullInfoSchema, type AddConnectionDto, type RefreshDto, type RestoreDto } from './connections.schemas.js';
import { parsePullKey } from './pull-key.js';
import { PullClient } from './pull.client.js';

const MAX_CONNECTIONS = 20;
const QUICK = { maxBytes: 2_000_000, timeoutMs: 20_000 };
/** The other side builds the whole copy before it sends any of it. */
const CLONE = { maxBytes: MAX_CLONE_BYTES, timeoutMs: 10 * 60_000 };

const columns = {
  id: connections.id,
  name: connections.name,
  url: connections.url,
  kind: connections.kind,
  maskText: connections.maskText,
  workspace: connections.workspace,
  expiresAt: connections.expiresAt,
  createdBy: users.name,
  createdAt: connections.createdAt,
  lastPulledAt: connections.lastPulledAt,
};

/** The side that pulls: other FlowDesks this workspace has a key for. */
@Injectable()
export class ConnectionsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly client: PullClient,
    private readonly clones: CloneService,
    private readonly refreshes: CloneRefreshService,
    private readonly sets: ConfigSetsService,
    private readonly recorder: ConfigRecorder,
  ) {}

  list() {
    return this.select().orderBy(desc(connections.createdAt));
  }

  async get(id: string) {
    const [row] = await this.select(id);
    if (!row) throw new NotFoundException('No such connection');
    return row;
  }

  /** Asks the other side what the key is for, and keeps both once it answers. */
  async add(actorId: string, { name, url, key }: AddConnectionDto) {
    if (!parsePullKey(key)) throw new BadRequestException('That isn’t a whole pull key: copy it again from the other FlowDesk');
    const [{ n }] = await this.db.select({ n: count() }).from(connections).where(inOrg(connections.orgId));
    if (n >= MAX_CONNECTIONS) throw new ConflictException('Remove a connection you no longer need first');
    const info = this.read(pullInfoSchema, await this.client.json({ url, key, path: '', ...QUICK }));
    if (info.kind === 'config_sets' && info.instance === (await this.recorder.instance())) throw new BadRequestException('That workspace is on this same FlowDesk, which config sets can’t be moved within');
    const id = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(connections)
        .values({
          orgId: orgId(),
          name,
          url,
          keyEncrypted: encryptSecret(key),
          kind: info.kind,
          maskText: info.maskText,
          workspace: info.workspace,
          sourceInstance: info.instance,
          expiresAt: new Date(info.expiresAt),
          createdById: actorId,
        })
        .returning({ id: connections.id });
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'organisation', entityId: orgId(), actorId, action: 'connection_added', changes: { connection: { from: null, to: `${name} (${url})` } } });
      return row.id;
    });
    return this.get(id);
  }

  async remove(actorId: string, id: string) {
    await this.db.transaction(async (tx) => {
      const [gone] = await tx.delete(connections).where(and(eq(connections.id, id), inOrg(connections.orgId))).returning({ name: connections.name, url: connections.url });
      if (!gone) throw new NotFoundException('No such connection');
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'organisation', entityId: orgId(), actorId, action: 'connection_removed', changes: { connection: { from: `${gone.name} (${gone.url})`, to: null } } });
    });
  }

  /** The other side's complete sets, and whether one of that name was already retrieved from there. */
  async configSets(id: string) {
    const at = await this.source(id, ['config_sets']);
    const sets = this.read(pullableSetsSchema, await this.client.json({ ...at, path: '/config-sets', ...QUICK }));
    const here = await this.db
      .select({ id: configSets.id, name: configSets.name, state: configSets.state })
      .from(configSets)
      .where(and(inOrg(configSets.orgId), eq(configSets.sourceInstance, at.sourceInstance)))
      .orderBy(desc(configSets.createdAt));
    return sets.map((s) => ({ ...s, here: here.find((h) => h.name === s.name) ?? null }));
  }

  /** Retrieved like an uploaded file: checked the same way, and nothing changes until it's committed. */
  async retrieve(actorId: string, id: string, setId: string, trust: boolean) {
    const at = await this.source(id, ['config_sets']);
    const file = await this.client.fetch({ ...at, path: `/config-sets/${setId}`, maxBytes: 20_000_000, timeoutMs: 60_000 });
    const set = await this.sets.retrieve(actorId, file.toString('utf8'), trust);
    await this.pulled(id);
    return set;
  }

  async restore(actorId: string, id: string, { name, trust, admin }: RestoreDto) {
    this.clones.checkMayMake();
    const bytes = await this.clone(id);
    const report = await this.clones.restore(actorId, bytes, { name, trust, admin: admin && { ...admin, name: admin.name || admin.email } });
    await this.pulled(id);
    return report;
  }

  async refresh(actorId: string, id: string, options: RefreshDto) {
    // Before anything is fetched: a mistyped name shouldn't cost a whole copy.
    await this.refreshes.check(orgId(), options.confirm);
    const bytes = await this.clone(id);
    const report = await this.refreshes.refresh(actorId, orgId(), bytes, options);
    await this.pulled(id);
    return report;
  }

  private async clone(id: string) {
    const at = await this.source(id, ['test', 'move']);
    return this.client.fetch({ ...at, path: '/clone', method: 'POST', ...CLONE });
  }

  private async source(id: string, kinds: PullKind[]) {
    const [row] = await this.db
      .select()
      .from(connections)
      .where(and(eq(connections.id, id), inOrg(connections.orgId)));
    if (!row) throw new NotFoundException('No such connection');
    if (!kinds.includes(row.kind)) throw new BadRequestException('This connection’s key was made for something else');
    let key: string;
    try {
      key = decryptSecret(row.keyEncrypted);
    } catch {
      throw new BadRequestException('The saved key can’t be read any more, as SECRETS_KEY changed. Remove the connection and add it again.');
    }
    return { url: row.url, key, sourceInstance: row.sourceInstance };
  }

  private read<T>(schema: z.ZodType<T>, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new BadRequestException('The other FlowDesk’s answer can’t be read. Check that both are up to date.');
    return parsed.data;
  }

  private async pulled(id: string) {
    await this.db.update(connections).set({ lastPulledAt: new Date() }).where(eq(connections.id, id));
  }

  private select(id?: string) {
    return this.db
      .select(columns)
      .from(connections)
      .leftJoin(users, eq(users.id, connections.createdById))
      .where(and(inOrg(connections.orgId), id ? eq(connections.id, id) : undefined));
  }
}
