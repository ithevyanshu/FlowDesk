import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { StorageDisk } from '@nestjs/storage';
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  notInArray,
  sql,
} from 'drizzle-orm';
import {
  mfaFailures,
  refreshTokens,
  sessions,
} from '../database/auth-schema.js';
import type { Db } from '../database/db.js';
import {
  aiAgents,
  attachments,
  auditLog,
  cloneBackups,
  configSets,
  dataImports,
  organisations,
  tickets,
  transferLinks,
  users,
} from '../database/schema.js';
import { HrPeopleService } from '../hr/hr-people.service.js';
import { normalizeEmail } from '../users/normalize-email.js';
import {
  backupKey,
  CloneFileError,
  decodeClone,
  encodeClone,
  oneCopyAtATime,
  MAX_BACKUP_UNPACKED,
  type ClonePayload,
} from './clone-file.js';
import { CLONE_TABLES } from './clone-tables.js';
import { CloneService } from './clone.service.js';

type Row = Record<string, unknown>;

/** How long a backup taken before a refresh can be put back. */
const KEEP_DAYS = 7;
const NIL = '00000000-0000-0000-0000-000000000000';

export interface RefreshOptions {
  /** The workspace's name, typed to confirm. */
  confirm: string;
  trust: boolean;
  /** Its admins keep their accounts, passwords and sign-ins (whoever refreshes always does). */
  keepAdmins: boolean;
  /** Its AI agents' keys, for agents of the same name and provider in the clone. */
  keepAgentKeys: boolean;
  /** Its logo, brand name, plan and rate limits, so a test workspace still looks like one. */
  keepBranding: boolean;
}

export interface RefreshReport {
  counts: Record<string, number>;
  kept: { people: number; agentKeys: number; branding: boolean };
  backup: { id: string; expiresAt: string };
  notes: string[];
}

/**
 * Refreshing a workspace from a clone: the clone replaces everything in it (setup, people,
 * tickets, files, history) but what it keeps, and the workspace's id stays, so links and
 * sign-ins of the people kept still work. A backup taken first, in the same transaction, can be
 * put back for 7 days. See docs/design/instance-transfer.md.
 */
@Injectable()
export class CloneRefreshService {
  private readonly logger = new Logger(CloneRefreshService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly disk: StorageDisk,
    private readonly clones: CloneService,
    private readonly hrPeople: HrPeopleService,
  ) {}

  async backups(org: string) {
    const rows = await this.db
      .select({
        id: cloneBackups.id,
        replacedBy: cloneBackups.replacedBy,
        sizeBytes: cloneBackups.sizeBytes,
        createdAt: cloneBackups.createdAt,
        expiresAt: cloneBackups.expiresAt,
        undoneAt: cloneBackups.undoneAt,
        createdBy: users.name,
      })
      .from(cloneBackups)
      .leftJoin(users, eq(users.id, cloneBackups.createdById))
      .where(
        and(
          eq(cloneBackups.orgId, org),
          gt(cloneBackups.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(cloneBackups.createdAt));
    // Only the latest refresh can be undone: undoing an older one would skip the newer.
    const latest = rows.find((r) => !r.undoneAt)?.id;
    return rows.map((r) => ({ ...r, canUndo: r.id === latest }));
  }

  /** Whether a refresh could start: a backup can be made, and the name was typed right. */
  async check(org: string, confirm: string) {
    this.key();
    await this.confirmed(org, confirm);
  }

  refresh(
    actorId: string,
    org: string,
    bytes: Buffer,
    options: RefreshOptions,
  ) {
    return oneCopyAtATime(() => this.refreshNow(actorId, org, bytes, options));
  }

  private async refreshNow(
    actorId: string,
    org: string,
    bytes: Buffer,
    options: RefreshOptions,
  ): Promise<RefreshReport> {
    const key = this.key();
    const current = await this.confirmed(org, options.confirm);
    const payload = await this.clones.open(bytes, options.trust);
    const { manifest } = payload;
    const test = manifest.mode === 'test';
    const notes: string[] = [];

    // Who stays: whoever is refreshing, and the admins if kept. A moved person with the same email
    // is the same person: their row here stays and the clone's rows point at it.
    const keptPeople = await this.db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(
        and(
          eq(users.orgId, org),
          options.keepAdmins
            ? sql`(${users.id} = ${actorId} or ('admin' = any(${users.roles}) and ${users.active}))`
            : eq(users.id, actorId),
        ),
      );
    const keptEmails = new Map(keptPeople.map((p) => [p.email, p.id]));
    const people = new Map<string, string>();
    if (!test)
      for (const u of payload.tables.users ?? []) {
        const here = keptEmails.get(normalizeEmail(String(u.email)));
        if (here) people.set(String(u.id).toLowerCase(), here);
      }
    await this.clones.checkPeople(payload, [], org, new Set(keptEmails.keys()));

    const orgPatch: Row = {
      name: current.name,
      createdAt: current.createdAt,
      hrEnabled: current.hrEnabled,
      employeeCounter: current.employeeCounter,
      // Set here, whatever the clone says.
      plan: current.plan,
      rateLimits: current.rateLimits,
      twoStep: current.twoStep,
    };
    if (options.keepBranding)
      Object.assign(orgPatch, {
        logoKey: current.logoKey,
        brandName: current.brandName,
        showFlowdesk: current.showFlowdesk,
      });
    const agentKeys = new Map<string, Row>();
    if (options.keepAgentKeys) {
      const agents = await this.db
        .select()
        .from(aiAgents)
        .where(eq(aiAgents.orgId, org));
      for (const a of agents)
        if (a.apiKeyEncrypted)
          agentKeys.set(`${a.provider}:${a.name}`, {
            apiKeyEncrypted: a.apiKeyEncrypted,
            apiKeyHint: a.apiKeyHint,
            enabled: a.enabled,
          });
    }

    const written: string[] = [];
    const replacedBy = `${manifest.organisation} on ${manifest.sourceName}`;
    let report!: Omit<RefreshReport, 'notes'>;
    let ids = new Map<string, string>();
    let oldFiles: string[] = [];
    try {
      await this.db.transaction(async (tx) => {
        await this.lock(tx, org);
        oldFiles = await this.files(tx, org, !options.keepBranding);
        const backup = await this.takeBackup(
          tx,
          org,
          actorId,
          replacedBy,
          key,
          written,
        );
        await this.wipe(tx, org, [...keptEmails.values()]);
        const loaded = await this.clones.load(tx, payload, {
          org,
          existing: true,
          sameIds: false,
          people,
          orgPatch,
          agentKeys,
          written,
          notes,
        });
        ids = loaded.ids;
        await tx.insert(auditLog).values({
          orgId: org,
          entityType: 'organisation',
          entityId: org,
          actorId,
          action: 'refreshed',
          changes: { clone: { from: null, to: replacedBy } },
        });
        const usedKeys = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(aiAgents)
          .where(
            and(
              eq(aiAgents.orgId, org),
              sql`${aiAgents.apiKeyEncrypted} <> ''`,
            ),
          );
        report = {
          counts: loaded.counts,
          kept: {
            people: keptPeople.length,
            agentKeys: options.keepAgentKeys ? usedKeys[0].n : 0,
            branding: options.keepBranding,
          },
          backup: { id: backup.id, expiresAt: backup.expiresAt.toISOString() },
        };
      });
    } catch (e) {
      if (written.length)
        await this.disk.delete(written).catch(() => undefined);
      throw e;
    }
    await this.removeFiles(oldFiles);
    await this.clones.afterLoad(org, payload, ids);
    if (test)
      notes.push(
        `The clone’s people arrived switched off, without passwords. ${keptPeople.length === 1 ? 'You' : `The ${keptPeople.length} people kept`} sign in as before.`,
      );
    if (keptPeople.length)
      notes.push(
        'The people kept aren’t in any group now: add them to the clone’s groups if they need to work tickets.',
      );
    return { ...report, notes };
  }

  /** Puts the workspace back as it was before its latest refresh. */
  undo(actorId: string, org: string, backupId: string, confirm: string) {
    return oneCopyAtATime(() => this.undoNow(actorId, org, backupId, confirm));
  }

  private async undoNow(
    actorId: string,
    org: string,
    backupId: string,
    confirm: string,
  ) {
    const key = this.key();
    await this.confirmed(org, confirm);
    const [backup] = await this.db
      .select()
      .from(cloneBackups)
      .where(
        and(
          eq(cloneBackups.id, backupId),
          eq(cloneBackups.orgId, org),
          isNull(cloneBackups.undoneAt),
          gt(cloneBackups.expiresAt, new Date()),
        ),
      );
    if (!backup)
      throw new NotFoundException(
        'That backup has expired or was already put back',
      );
    const [later] = await this.db
      .select({ id: cloneBackups.id })
      .from(cloneBackups)
      .where(
        and(
          eq(cloneBackups.orgId, org),
          isNull(cloneBackups.undoneAt),
          sql`${cloneBackups.createdAt} > (select b.created_at from clone_backups b where b.id = ${backup.id})`,
        ),
      );
    if (later)
      throw new ConflictException(
        'A later refresh has its own backup: undo that one first.',
      );

    let payload: ClonePayload;
    try {
      ({ payload } = decodeClone(
        await this.disk.getBuffer(backup.storageKey),
        key,
        MAX_BACKUP_UNPACKED,
      ));
    } catch (e) {
      if (e instanceof CloneFileError)
        throw new BadRequestException(
          'The backup can’t be opened: was SECRETS_KEY changed since the refresh?',
        );
      throw e;
    }
    if (!(payload.tables.users ?? []).some((u) => u.id === actorId))
      throw new ConflictException(
        'Ask an admin who was in the workspace before the refresh to undo it: undoing it removes your account.',
      );
    await this.clones.checkPeople(payload, [], org);

    const written: string[] = [];
    let oldFiles: string[] = [];
    try {
      await this.db.transaction(async (tx) => {
        await this.lock(tx, org);
        oldFiles = await this.files(tx, org, true);
        await this.wipe(tx, org, [actorId]);
        await this.clones.load(tx, payload, {
          org,
          existing: true,
          sameIds: true,
          people: new Map([[actorId, actorId]]),
          orgPatch: {},
          agentKeys: new Map(),
          written,
          notes: [],
        });
        // The links config sets use, as they were.
        const links = (payload.tables.transfer_links ?? []).map((l) => ({
          ...l,
          orgId: org,
          updatedAt: new Date(String(l.updatedAt)),
        }));
        if (links.length)
          await tx
            .insert(transferLinks)
            .values(links as never)
            .onConflictDoNothing();
        await tx
          .update(cloneBackups)
          .set({ undoneAt: new Date() })
          .where(eq(cloneBackups.id, backup.id));
        await tx.insert(auditLog).values({
          orgId: org,
          entityType: 'organisation',
          entityId: org,
          actorId,
          action: 'refresh_undone',
          changes: { clone: { from: backup.replacedBy, to: null } },
        });
      });
    } catch (e) {
      if (written.length)
        await this.disk.delete(written).catch(() => undefined);
      throw e;
    }
    await this.removeFiles([...oldFiles, backup.storageKey]);
    await this.clones.reloadCaches();
    return { undone: backup.id, replacedBy: backup.replacedBy };
  }

  // ——— Pieces ———

  private key() {
    const key = backupKey();
    if (!key)
      throw new BadRequestException(
        'Set SECRETS_KEY on this server first: the backup taken before a refresh holds everyone’s passwords, so it’s always encrypted.',
      );
    return key;
  }

  private async confirmed(org: string, confirm: string) {
    const [current] = await this.db
      .select()
      .from(organisations)
      .where(eq(organisations.id, org));
    if (!current) throw new NotFoundException('Workspace not found');
    if (confirm.trim() !== current.name.trim())
      throw new BadRequestException(
        `Type the workspace’s name, ${current.name}, to confirm`,
      );
    // A refresh replaces the accounts employee records belong to, HR's own included, and no clone
    // carries the records back.
    if (await this.hrPeople.hasRecords(org))
      throw new ConflictException(
        'This workspace holds employee records, which a refresh would cut off from their accounts. Refresh a workspace without them.',
      );
    return current;
  }

  /** One refresh or undo at a time per workspace. */
  private async lock(tx: Db, org: string) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${'clone:' + org}))`,
    );
  }

  /** The workspace's files, deleted once it's been replaced (the backup holds them). */
  private async files(tx: Db, org: string, logo: boolean) {
    const rows = await tx
      .select({ key: attachments.storageKey })
      .from(attachments)
      .where(
        inArray(
          attachments.ticketId,
          tx
            .select({ id: tickets.id })
            .from(tickets)
            .where(eq(tickets.orgId, org)),
        ),
      );
    const [o] = await tx
      .select({ logoKey: organisations.logoKey })
      .from(organisations)
      .where(eq(organisations.id, org));
    return [
      ...rows.map((r) => r.key),
      ...(logo && o?.logoKey ? [o.logoKey] : []),
    ];
  }

  private async takeBackup(
    tx: Db,
    org: string,
    actorId: string,
    replacedBy: string,
    key: string,
    written: string[],
  ) {
    const payload = await this.clones.collect(
      org,
      { mode: 'move', maskText: false },
      tx,
    );
    payload.tables.transfer_links = JSON.parse(
      JSON.stringify(
        await tx
          .select()
          .from(transferLinks)
          .where(eq(transferLinks.orgId, org)),
      ),
    ) as Row[];
    const { bytes } = encodeClone(payload, key, MAX_BACKUP_UNPACKED);
    const storageKey = `clone-backup-${randomUUID()}.flowdesk-clone`;
    await this.disk.put(storageKey, bytes);
    written.push(storageKey);
    const [row] = await tx
      .insert(cloneBackups)
      .values({
        orgId: org,
        storageKey,
        replacedBy,
        sizeBytes: bytes.length,
        createdById: actorId,
        expiresAt: new Date(Date.now() + KEEP_DAYS * 24 * 60 * 60 * 1000),
      })
      .returning({ id: cloneBackups.id, expiresAt: cloneBackups.expiresAt });
    return row;
  }

  /**
   * Removes everything a clone carries from the workspace, but the people kept and their own
   * rows. What a clone doesn't carry: sign-in sessions of the people leaving go; config sets
   * stay (unowned where their maker left); import history and config set links go, as the
   * records they name are gone.
   */
  private async wipe(tx: Db, org: string, kept: string[]) {
    const keep = kept.length ? kept : [NIL];
    const leaving = () =>
      tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.orgId, org), notInArray(users.id, keep)));
    const leavingText = () =>
      tx
        .select({ id: sql<string>`${users.id}::text` })
        .from(users)
        .where(and(eq(users.orgId, org), notInArray(users.id, keep)));
    await tx.delete(sessions).where(inArray(sessions.userId, leavingText()));
    await tx
      .delete(refreshTokens)
      .where(inArray(refreshTokens.userId, leavingText()));
    await tx
      .delete(mfaFailures)
      .where(inArray(mfaFailures.userId, leavingText()));
    await tx
      .update(configSets)
      .set({ createdById: null })
      .where(inArray(configSets.createdById, leaving()));
    await tx
      .update(configSets)
      .set({ committedById: null })
      .where(inArray(configSets.committedById, leaving()));
    await tx.delete(dataImports).where(eq(dataImports.orgId, org));
    await tx.delete(transferLinks).where(eq(transferLinks.orgId, org));
    for (const t of [...CLONE_TABLES].reverse()) {
      if (t.name === 'organisations') continue;
      const mine = t.where(tx, org);
      await tx
        .delete(t.table)
        .where(t.person ? and(mine, notInArray(t.person, keep)) : mine);
    }
  }

  private async removeFiles(keys: string[]) {
    if (!keys.length) return;
    await this.disk
      .delete(keys)
      .catch((e: unknown) =>
        this.logger.warn(`Clone refresh: old files not removed: ${String(e)}`),
      );
  }

  /**
   * Expired backups go, in every workspace, files and all: run hourly. The file goes first, so
   * one that can't be deleted keeps its row and is tried again, never left behind unnoticed.
   */
  async prune(now = new Date()) {
    const old = await this.db
      .select({
        id: cloneBackups.id,
        key: cloneBackups.storageKey,
      })
      .from(cloneBackups)
      .where(lt(cloneBackups.expiresAt, now));
    let deleted = 0;
    for (const backup of old) {
      try {
        // Already gone if the backup was put back; deleting it again is harmless.
        await this.disk.delete([backup.key]);
        await this.db
          .delete(cloneBackups)
          .where(eq(cloneBackups.id, backup.id));
        deleted++;
      } catch (e) {
        this.logger.error(
          `Clone refresh: expired backup ${backup.id} not deleted, trying again in an hour: ${String(e)}`,
        );
      }
    }
    return deleted;
  }
}
