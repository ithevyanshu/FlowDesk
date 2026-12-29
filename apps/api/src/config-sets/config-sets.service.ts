import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { AccessService } from '../access/access.service.js';
import { appUrl } from '../assistant/links.js';
import type { Db } from '../database/db.js';
import {
  auditLog,
  configCurrent,
  configSetEntries,
  configSets,
  transferLinks,
  users,
  type CommitLogEntry,
  type ConfigSetState,
} from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import {
  ADAPTERS,
  hashOf,
  REF_TABLE,
  type ConfigTable,
  type Tx,
} from './adapters.js';
import {
  FILE_FORMAT,
  FILE_VERSION,
  fileSchema,
  sign,
  verify,
  type ConfigSetFile,
} from './file.js';
import { ConfigRecorder } from './recorder.service.js';

export type PreviewResult =
  | 'create'
  | 'update'
  | 'delete'
  | 'unchanged'
  | 'conflict'
  | 'missing'
  | 'blocked';

export interface PreviewRow {
  entryId: string;
  table: ConfigTable;
  label: string;
  name: string;
  op: 'upsert' | 'delete';
  reason: string | null;
  result: PreviewResult;
  message: string;
  choice: 'take' | 'skip' | null;
  /** What commit will do with it: apply, skip, or wait for the admin to choose. */
  action: 'apply' | 'skip' | 'choose';
}

/** Commit log entry, with the link it replaced so back-out can put it back. */
interface LogEntry extends CommitLogEntry {
  sourceId: string;
  op: 'upsert' | 'delete' | 'link';
  linkBefore: { targetId: string; lastHash: string } | null;
}

const ENTITY = '00000000-0000-0000-0000-000000000000';
const DELETED = 'deleted';

/** Thrown to roll back a preview's trial commit. */
class Rollback extends Error {}

/** A reference that isn't here: the admin skips the row or brings the record first. */
const isMissing = (e: unknown) =>
  e instanceof Error && /^(Nobody|Nothing) called /.test(e.message);

@Injectable()
export class ConfigSetsService {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly recorder: ConfigRecorder,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
  ) {}

  // ——— Sets ———

  async list(actorId: string) {
    const counts = this.db
      .select({ setId: configSetEntries.setId, n: count().as('n') })
      .from(configSetEntries)
      .groupBy(configSetEntries.setId)
      .as('counts');
    const sets = await this.db
      .select({
        id: configSets.id,
        name: configSets.name,
        description: configSets.description,
        state: configSets.state,
        isDefault: configSets.isDefault,
        sourceName: configSets.sourceName,
        signed: configSets.signed,
        createdBy: users.name,
        updatedAt: configSets.updatedAt,
        committedAt: configSets.committedAt,
        entries: sql<number>`coalesce(${counts.n}, 0)::int`,
      })
      .from(configSets)
      .leftJoin(counts, eq(counts.setId, configSets.id))
      .leftJoin(users, eq(users.id, configSets.createdById))
      .where(inOrg(configSets.orgId))
      .orderBy(desc(configSets.updatedAt));
    const current = await this.recorder.currentSet(actorId);
    return { sets, current: current.id };
  }

  async get(id: string) {
    const set = await this.set(id);
    const entries = await this.db
      .select({
        id: configSetEntries.id,
        table: configSetEntries.table,
        rowId: configSetEntries.rowId,
        op: configSetEntries.op,
        name: configSetEntries.name,
        data: configSetEntries.data,
        actorName: configSetEntries.actorName,
        reason: configSetEntries.reason,
        choice: configSetEntries.choice,
        updatedAt: configSetEntries.updatedAt,
      })
      .from(configSetEntries)
      .where(eq(configSetEntries.setId, id))
      .orderBy(desc(configSetEntries.updatedAt));
    const { commitLog, ...rest } = set;
    return {
      ...rest,
      committedRows:
        commitLog?.filter((l) => (l as LogEntry).op !== 'link').length ?? 0,
      entries: entries.map((e) => ({
        ...e,
        label: ADAPTERS[e.table as ConfigTable]?.label ?? e.table,
      })),
    };
  }

  async create(actorId: string, input: { name: string; description?: string }) {
    const [set] = await this.db
      .insert(configSets)
      .values({
        orgId: orgId(),
        name: input.name,
        description: input.description ?? '',
        createdById: actorId,
      })
      .returning();
    await this.makeCurrent(actorId, set.id);
    await this.audit(actorId, 'created', {
      configSet: { from: null, to: set.name },
    });
    return set;
  }

  async update(
    actorId: string,
    id: string,
    input: {
      name?: string;
      description?: string;
      state?: 'in_progress' | 'complete' | 'ignore';
    },
  ) {
    const set = await this.local(id);
    const { state, ...text } = input;
    if (state && state !== set.state) {
      if (set.isDefault)
        throw new ConflictException(
          'The Default set stays in progress: move its entries to a set of their own to ship them.',
        );
      if (set.state === 'complete' && state === 'in_progress') {
        // What was exported stays as it was: reopening makes a copy to keep working in.
        return this.copy(actorId, set);
      }
      if (state === 'complete') {
        const [{ n }] = await this.db
          .select({ n: count() })
          .from(configSetEntries)
          .where(eq(configSetEntries.setId, id));
        if (!n) throw new BadRequestException('This set has no changes yet');
      }
    }
    const [after] = await this.db
      .update(configSets)
      .set({
        ...text,
        ...(state && {
          state,
          completedAt: state === 'complete' ? new Date() : null,
        }),
        updatedAt: new Date(),
      })
      .where(eq(configSets.id, id))
      .returning();
    if (state && state !== set.state)
      await this.audit(actorId, 'updated', {
        [set.name]: { from: set.state, to: state },
      });
    return after;
  }

  async remove(actorId: string, id: string) {
    const set = await this.set(id);
    if (set.isDefault)
      throw new ConflictException('The Default set can’t be deleted');
    if (set.state === 'committed')
      throw new ConflictException(
        'Back the set out first, or keep it as a record of what was committed',
      );
    if (set.state === 'in_progress' || set.state === 'complete')
      throw new ConflictException('Mark the set Ignore before deleting it');
    await this.db.delete(configSets).where(eq(configSets.id, id));
    await this.audit(actorId, 'deleted', {
      configSet: { from: set.name, to: null },
    });
  }

  async current(actorId: string) {
    return this.recorder.currentSet(actorId);
  }

  async makeCurrent(actorId: string, setId: string | null) {
    if (!setId) {
      await this.db
        .delete(configCurrent)
        .where(eq(configCurrent.userId, actorId));
      return this.recorder.currentSet(actorId);
    }
    const set = await this.local(setId);
    if (set.state !== 'in_progress')
      throw new ConflictException('Only a set in progress can record changes');
    await this.db
      .insert(configCurrent)
      .values({ userId: actorId, setId })
      .onConflictDoUpdate({ target: configCurrent.userId, set: { setId } });
    return this.recorder.currentSet(actorId);
  }

  async removeEntry(setId: string, entryId: string) {
    const set = await this.local(setId);
    if (set.state !== 'in_progress')
      throw new ConflictException('Only a set in progress can change');
    const gone = await this.db
      .delete(configSetEntries)
      .where(
        and(
          eq(configSetEntries.id, entryId),
          eq(configSetEntries.setId, setId),
        ),
      )
      .returning({ id: configSetEntries.id });
    if (!gone.length) throw new NotFoundException();
  }

  /** Moves entries to another set in progress; an entry there for the same record is replaced. */
  async move(setId: string, entryIds: string[], toSetId: string) {
    const [from, to] = [await this.local(setId), await this.local(toSetId)];
    if (from.state !== 'in_progress' || to.state !== 'in_progress')
      throw new ConflictException('Both sets must be in progress');
    if (from.id === to.id) return;
    await this.db.transaction(async (tx) => {
      const moving = await tx
        .select()
        .from(configSetEntries)
        .where(
          and(
            eq(configSetEntries.setId, setId),
            inArray(configSetEntries.id, entryIds),
          ),
        );
      for (const e of moving) {
        await tx
          .delete(configSetEntries)
          .where(
            and(
              eq(configSetEntries.setId, toSetId),
              eq(configSetEntries.table, e.table),
              eq(configSetEntries.rowId, e.rowId),
            ),
          );
        await tx
          .update(configSetEntries)
          .set({ setId: toSetId })
          .where(eq(configSetEntries.id, e.id));
      }
    });
  }

  // ——— Export ———

  async export(
    actorId: string,
    id: string,
    /** The pull key another FlowDesk used, when it wasn't downloaded by hand. */
    pullKey?: string,
  ): Promise<{ filename: string; file: ConfigSetFile }> {
    const set = await this.local(id);
    if (set.state !== 'complete')
      throw new ConflictException(
        'Mark the set Complete before exporting it, so the file matches what was reviewed',
      );
    const rows = await this.db
      .select()
      .from(configSetEntries)
      .where(eq(configSetEntries.setId, id))
      .orderBy(asc(configSetEntries.updatedAt));
    const entries: ConfigSetFile['entries'] = rows.map((e) => ({
      table: e.table as ConfigTable,
      id: e.rowId,
      op: e.op,
      name: e.name,
      key: e.key,
      data: e.data,
      reason: null,
      actor: e.actorName,
      updatedAt: e.updatedAt.toISOString(),
    }));
    await this.addDependencies(entries);
    const file = sign({
      format: FILE_FORMAT,
      version: FILE_VERSION,
      schema: await this.schemaVersion(),
      set: {
        id: set.id,
        name: set.name,
        description: set.description,
        instance: await this.recorder.instance(),
        instanceName: appUrl(),
        exported: new Date().toISOString(),
      },
      entries,
    });
    await this.audit(actorId, 'exported', {
      configSet: { from: null, to: set.name },
      ...(pullKey && { pullKey: { from: null, to: pullKey } }),
    });
    const slug =
      set.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'config-set';
    return { filename: `${slug}.configset.json`, file };
  }

  /** Records a set's entries point at, and that the set doesn't carry, come along as they are now. */
  private async addDependencies(entries: ConfigSetFile['entries']) {
    const has = (table: ConfigTable, key: string) =>
      entries.some((e) => e.table === table && e.key === key);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.op !== 'upsert' || !e.data) continue;
      for (const ref of ADAPTERS[e.table].refs(e.data)) {
        const table = REF_TABLE[ref.kind];
        if (!table || has(table, ref.name.toLowerCase())) continue;
        const rowId = await ADAPTERS[table].findByKey(
          this.db,
          ref.name.toLowerCase(),
        );
        const snap = rowId && (await ADAPTERS[table].snapshot(this.db, rowId));
        if (!rowId || !snap) continue;
        entries.push({
          table,
          id: rowId,
          op: 'upsert',
          name: snap.name,
          key: snap.key,
          data: snap.data,
          reason: `Included because ${e.name} needs it`,
        });
      }
    }
  }

  // ——— Retrieve, preview, commit ———

  async retrieve(actorId: string, content: string, trust: boolean) {
    let raw: unknown;
    try {
      raw = JSON.parse(content);
    } catch {
      throw new BadRequestException(
        'This isn’t a config set file: it isn’t JSON',
      );
    }
    const parsed = fileSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new BadRequestException(
        `This isn’t a config set file FlowDesk can read: ${issue?.path.join('.') || 'file'}: ${issue?.message}`,
      );
    }
    const file = parsed.data;
    if (
      file.version > FILE_VERSION ||
      file.schema > (await this.schemaVersion())
    ) {
      throw new BadRequestException(
        'This set comes from a newer FlowDesk. Update this instance first.',
      );
    }
    const check = verify(file);
    if (check === 'invalid')
      throw new BadRequestException(
        'The file’s signature doesn’t match: it was edited after export, or signed with another transfer key.',
      );
    if (file.set.instance === (await this.recorder.instance()))
      throw new BadRequestException(
        'This set was made on this instance: its changes are already here.',
      );
    if (check === 'unsigned' && !trust) {
      throw new BadRequestException(
        'The file isn’t signed with this instance’s transfer key. Retrieve it only if you trust where it came from.',
      );
    }
    return this.db.transaction(async (tx) => {
      const [set] = await tx
        .insert(configSets)
        .values({
          orgId: orgId(),
          name: file.set.name,
          description: file.set.description,
          state: 'retrieved',
          sourceInstance: file.set.instance,
          sourceName: file.set.instanceName,
          signed: check === 'valid',
          createdById: actorId,
        })
        .returning();
      // A file can name a record twice (e.g. a set and its dependency): the last one wins.
      const byRow = new Map(file.entries.map((e) => [`${e.table}:${e.id}`, e]));
      for (const e of byRow.values()) {
        await tx.insert(configSetEntries).values({
          setId: set.id,
          table: e.table,
          rowId: e.id,
          op: e.op,
          name: e.name,
          key: e.key,
          data: e.data,
          hash: hashOf(e.op === 'delete' ? null : e.data),
          actorName: e.actor ?? '',
          reason: e.reason ?? null,
        });
      }
      await tx.insert(auditLog).values({
        orgId: orgId(),
        entityType: 'config_set',
        entityId: set.id,
        actorId,
        action: 'retrieved',
        changes: { configSet: { from: file.set.instanceName, to: set.name } },
      });
      return set;
    });
  }

  async choose(setId: string, entryId: string, choice: 'take' | 'skip' | null) {
    const set = await this.set(setId);
    if (set.state !== 'retrieved')
      throw new ConflictException(
        'Choices are for retrieved sets that aren’t committed',
      );
    const done = await this.db
      .update(configSetEntries)
      .set({ choice })
      .where(
        and(
          eq(configSetEntries.id, entryId),
          eq(configSetEntries.setId, setId),
        ),
      )
      .returning({ id: configSetEntries.id });
    if (!done.length) throw new NotFoundException();
  }

  /** What committing would do to each entry: a trial commit, rolled back. */
  async preview(setId: string) {
    const set = await this.retrieved(setId);
    let rows: PreviewRow[] = [];
    try {
      await this.db.transaction(async (tx) => {
        rows = await this.run(tx, set, null);
        throw new Rollback();
      });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    }
    const counts: Partial<Record<PreviewResult, number>> = {};
    for (const r of rows) counts[r.result] = (counts[r.result] ?? 0) + 1;
    return { rows, counts, ready: rows.every((r) => r.action !== 'choose') };
  }

  async commit(actorId: string, setId: string) {
    const set = await this.retrieved(setId);
    const log: LogEntry[] = [];
    const rows = await this.db.transaction(async (tx) => {
      const rows = await this.run(tx, set, { actorId, log });
      const waiting = rows.filter((r) => r.action === 'choose');
      if (waiting.length)
        throw new ConflictException(
          `Settle ${waiting.length} row${waiting.length === 1 ? '' : 's'} first: ${waiting
            .map((r) => r.name)
            .slice(0, 5)
            .join(', ')}`,
        );
      await tx
        .update(configSets)
        .set({
          state: 'committed',
          committedAt: new Date(),
          committedById: actorId,
          commitLog: log,
          updatedAt: new Date(),
        })
        .where(eq(configSets.id, setId));
      const applied = rows.filter((r) => r.action === 'apply').length;
      await tx.insert(auditLog).values({
        orgId: orgId(),
        entityType: 'config_set',
        entityId: setId,
        actorId,
        action: 'committed',
        changes: { [set.name]: { from: null, to: `${applied} changes` } },
      });
      return rows;
    });
    await this.refresh();
    return {
      applied: rows.filter((r) => r.action === 'apply').length,
      skipped: rows.filter((r) => r.action === 'skip').length,
    };
  }

  /**
   * Plans every entry and applies the ones that will be applied, in dependency order, each in a
   * savepoint so a failure marks its row and the rest carry on. A preview rolls it all back; a
   * commit keeps it, logs each row's state from before, and records the changes in the
   * committer's current set so the set can move on to the next instance.
   */
  private async run(
    tx: Tx & Pick<Db, 'transaction'>,
    set: typeof configSets.$inferSelect,
    commit: { actorId: string; log: LogEntry[] } | null,
  ) {
    const entries = (
      await tx
        .select()
        .from(configSetEntries)
        .where(eq(configSetEntries.setId, set.id))
    ).sort(
      (a, b) =>
        (ADAPTERS[a.table as ConfigTable]?.order ?? 99) -
          (ADAPTERS[b.table as ConfigTable]?.order ?? 99) ||
        +a.updatedAt - +b.updatedAt,
    );
    const rows: PreviewRow[] = [];
    for (const e of entries) {
      const table = e.table as ConfigTable;
      const adapter = ADAPTERS[table];
      const row: PreviewRow = {
        entryId: e.id,
        table,
        label: adapter?.label ?? e.table,
        name: e.name,
        op: e.op,
        reason: e.reason,
        result: 'blocked',
        message: '',
        choice: e.choice,
        action: 'skip',
      };
      rows.push(row);
      if (!adapter) {
        row.message = 'This FlowDesk doesn’t know this kind of record';
      } else {
        const plan = await this.plan(tx, set.sourceInstance!, e);
        Object.assign(row, plan.row);
        const wanted =
          row.result === 'conflict'
            ? e.choice === 'take'
            : ['create', 'update', 'delete'].includes(row.result) &&
              e.choice !== 'skip';
        if (wanted) {
          try {
            await tx.transaction(async (sp) =>
              this.apply(
                sp,
                set.sourceInstance!,
                e,
                table,
                plan.targetId,
                plan.link,
                commit,
              ),
            );
          } catch (err) {
            row.result = isMissing(err) ? 'missing' : 'blocked';
            row.message =
              err instanceof Error ? err.message : 'It can’t be saved here';
          }
        } else if (commit && row.result === 'unchanged' && plan.targetId) {
          // Same here already: link them, so the next move finds it even after a rename.
          await this.link(
            tx,
            set.sourceInstance!,
            e,
            plan.targetId,
            plan.link,
            commit.log,
          );
        }
      }
      row.action = this.action(row, e.choice);
    }
    return rows;
  }

  private action(
    row: PreviewRow,
    choice: 'take' | 'skip' | null,
  ): PreviewRow['action'] {
    if (choice === 'skip') return 'skip';
    if (row.result === 'conflict')
      return choice === 'take' ? 'apply' : 'choose';
    if (row.result === 'missing' || row.result === 'blocked') return 'choose';
    return row.result === 'unchanged' ? 'skip' : 'apply';
  }

  private async plan(
    tx: Tx,
    source: string,
    e: typeof configSetEntries.$inferSelect,
  ) {
    const table = e.table as ConfigTable;
    const adapter = ADAPTERS[table];
    const say = (result: PreviewResult, message = '') => ({ result, message });
    const [link] = await tx
      .select({
        targetId: transferLinks.targetId,
        lastHash: transferLinks.lastHash,
      })
      .from(transferLinks)
      .where(
        and(
          inOrg(transferLinks.orgId),
          eq(transferLinks.table, table),
          eq(transferLinks.sourceInstance, source),
          eq(transferLinks.sourceId, e.rowId),
        ),
      );
    let targetId =
      link && (await adapter.raw(tx, link.targetId)) ? link.targetId : null;
    const linked = !!targetId;
    targetId ??= await adapter.findByKey(tx, e.key);
    const out = (row: { result: PreviewResult; message: string }) => ({
      row,
      targetId,
      link: link ?? null,
    });

    if (e.op === 'upsert') {
      const parsed = adapter.schema.safeParse(e.data);
      if (!parsed.success)
        return out(
          say(
            'blocked',
            `It doesn’t fit this FlowDesk: ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}`,
          ),
        );
    }
    const here = targetId ? await adapter.snapshot(tx, targetId) : null;
    const hereHash = here ? hashOf(here.data) : null;
    const changedHere = linked && hereHash !== link!.lastHash;

    if (e.op === 'delete') {
      if (!targetId) return out(say('unchanged', 'Already gone here'));
      if (changedHere)
        return out(say('conflict', 'Changed here since it was last moved'));
      if (!linked)
        return out(
          say(
            'conflict',
            'Never moved from that instance: check it’s the same record before deleting it',
          ),
        );
      return out(say('delete'));
    }
    if (!targetId) return out(say('create'));
    if (hereHash === e.hash) return out(say('unchanged'));
    if (!linked)
      return out(
        say(
          'conflict',
          'Already here with different settings, and never moved from that instance',
        ),
      );
    if (changedHere)
      return out(say('conflict', 'Changed here since it was last moved'));
    return out(say('update'));
  }

  private async apply(
    tx: Tx,
    source: string,
    e: typeof configSetEntries.$inferSelect,
    table: ConfigTable,
    targetId: string | null,
    link: { targetId: string; lastHash: string } | null,
    commit: { actorId: string; log: LogEntry[] } | null,
  ) {
    const adapter = ADAPTERS[table];
    const before = targetId ? await adapter.raw(tx, targetId) : null;
    if (e.op === 'delete') {
      const snap = commit && (await this.recorder.before(table, targetId!, tx));
      await adapter.remove(tx, targetId!);
      await tx
        .delete(transferLinks)
        .where(
          and(
            inOrg(transferLinks.orgId),
            eq(transferLinks.table, table),
            eq(transferLinks.sourceInstance, source),
            eq(transferLinks.sourceId, e.rowId),
          ),
        );
      if (commit) {
        commit.log.push({
          op: 'delete',
          table,
          targetId: targetId!,
          before,
          afterHash: DELETED,
          sourceId: e.rowId,
          linkBefore: link,
        });
        await this.recorder.recordDelete(
          commit.actorId,
          table,
          targetId!,
          snap,
          tx,
        );
      }
      return;
    }
    const id = await adapter.write(tx, e.data!, targetId);
    const after = await adapter.snapshot(tx, id);
    const afterHash = hashOf(after?.data ?? null);
    await this.upsertLink(tx, source, table, e.rowId, id, afterHash);
    if (commit) {
      commit.log.push({
        op: 'upsert',
        table,
        targetId: id,
        before,
        afterHash,
        sourceId: e.rowId,
        linkBefore: link,
      });
      await this.recorder.record(commit.actorId, table, id, tx);
    }
  }

  private async link(
    tx: Tx,
    source: string,
    e: typeof configSetEntries.$inferSelect,
    targetId: string,
    link: { targetId: string; lastHash: string } | null,
    log: LogEntry[],
  ) {
    const snap = await ADAPTERS[e.table as ConfigTable].snapshot(tx, targetId);
    await this.upsertLink(
      tx,
      source,
      e.table,
      e.rowId,
      targetId,
      hashOf(snap?.data ?? null),
    );
    log.push({
      op: 'link',
      table: e.table,
      targetId,
      before: null,
      afterHash: '',
      sourceId: e.rowId,
      linkBefore: link,
    });
  }

  private async upsertLink(
    tx: Tx,
    source: string,
    table: string,
    sourceId: string,
    targetId: string,
    lastHash: string,
  ) {
    await tx
      .insert(transferLinks)
      .values({
        orgId: orgId(),
        table,
        sourceInstance: source,
        sourceId,
        targetId,
        lastHash,
      })
      .onConflictDoUpdate({
        target: [
          transferLinks.orgId,
          transferLinks.table,
          transferLinks.sourceInstance,
          transferLinks.sourceId,
        ],
        set: { targetId, lastHash, updatedAt: new Date() },
      });
  }

  // ——— Back out ———

  /** Puts every committed row back as it was, unless one was changed here since. */
  async backOut(actorId: string, setId: string) {
    const set = await this.set(setId);
    if (set.state !== 'committed')
      throw new ConflictException('Only a committed set can be backed out');
    const log = (set.commitLog ?? []) as LogEntry[];
    await this.db.transaction(async (tx) => {
      const edited: string[] = [];
      for (const l of log) {
        if (l.op === 'link') continue;
        const adapter = ADAPTERS[l.table as ConfigTable];
        const snap = await adapter.snapshot(tx, l.targetId);
        const now = snap ? hashOf(snap.data) : DELETED;
        if (now !== l.afterHash) edited.push(snap?.name ?? l.targetId);
      }
      if (edited.length)
        throw new ConflictException(
          `Changed here since the commit, so it can’t be backed out: ${edited.slice(0, 10).join(', ')}`,
        );
      for (const l of [...log].reverse()) {
        const table = l.table as ConfigTable;
        if (l.op !== 'link') {
          const snap = await this.recorder.before(table, l.targetId, tx);
          await ADAPTERS[table].restore(tx, l.targetId, l.before);
          if (l.before)
            await this.recorder.record(actorId, table, l.targetId, tx);
          else
            await this.recorder.recordDelete(
              actorId,
              table,
              l.targetId,
              snap,
              tx,
            );
        }
        const where = and(
          inOrg(transferLinks.orgId),
          eq(transferLinks.table, table),
          eq(transferLinks.sourceInstance, set.sourceInstance!),
          eq(transferLinks.sourceId, l.sourceId),
        );
        if (l.linkBefore)
          await tx.update(transferLinks).set(l.linkBefore).where(where);
        else await tx.delete(transferLinks).where(where);
      }
      await tx
        .update(configSets)
        .set({ state: 'backed_out', updatedAt: new Date() })
        .where(eq(configSets.id, setId));
      await tx.insert(auditLog).values({
        orgId: orgId(),
        entityType: 'config_set',
        entityId: setId,
        actorId,
        action: 'backed_out',
        changes: { [set.name]: { from: 'committed', to: 'backed out' } },
      });
    });
    await this.refresh();
  }

  // ——— Helpers ———

  private async set(id: string) {
    const [set] = await this.db
      .select()
      .from(configSets)
      .where(and(eq(configSets.id, id), inOrg(configSets.orgId)));
    if (!set) throw new NotFoundException('Config set not found');
    return set;
  }

  private async local(id: string) {
    const set = await this.set(id);
    if (set.sourceInstance)
      throw new ConflictException(
        'This set was retrieved from another instance',
      );
    return set;
  }

  private async retrieved(id: string) {
    const set = await this.set(id);
    if (set.state !== 'retrieved')
      throw new ConflictException(
        set.sourceInstance
          ? `This set is ${set.state.replace('_', ' ')}`
          : 'Only sets retrieved from another instance are committed here',
      );
    return set;
  }

  private async copy(actorId: string, set: typeof configSets.$inferSelect) {
    return this.db.transaction(async (tx) => {
      const [copy] = await tx
        .insert(configSets)
        .values({
          orgId: orgId(),
          name: `${set.name} (reopened)`,
          description: set.description,
          createdById: actorId,
        })
        .returning();
      const entries = await tx
        .select()
        .from(configSetEntries)
        .where(eq(configSetEntries.setId, set.id));
      for (const { id: _id, setId: _set, ...e } of entries)
        await tx.insert(configSetEntries).values({ ...e, setId: copy.id });
      await tx
        .insert(configCurrent)
        .values({ userId: actorId, setId: copy.id })
        .onConflictDoUpdate({
          target: configCurrent.userId,
          set: { setId: copy.id },
        });
      return copy;
    });
  }

  /** Migrations applied here: a file from a FlowDesk with more is refused. */
  private async schemaVersion() {
    const { rows } = await this.db.execute<{ n: number }>(
      sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
    );
    return rows[0]?.n ?? 0;
  }

  /** Access rules and fields are kept in memory: reload them after a commit or back-out. */
  private async refresh() {
    await this.access.reload();
    await this.fields.reload();
  }

  private async audit(
    actorId: string,
    action: string,
    changes: Record<string, { from: unknown; to: unknown }>,
  ) {
    await this.db.insert(auditLog).values({
      orgId: orgId(),
      entityType: 'config_set',
      entityId: ENTITY,
      actorId,
      action,
      changes,
    });
  }
}

export type { ConfigSetState };
