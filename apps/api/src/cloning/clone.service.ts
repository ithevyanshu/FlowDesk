import { randomBytes, randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { StorageDisk } from '@nestjs/storage';
import { and, eq, getTableColumns, inArray, or, sql } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { AccessService } from '../access/access.service.js';
import { decryptSecret, encryptSecret } from '../assistant/secrets.js';
import { appUrl } from '../assistant/links.js';
import {
  ADAPTERS,
  CONFIG_TABLES,
  hashOf,
  type ConfigTable,
} from '../config-sets/adapters.js';
import { transferKey } from '../config-sets/file.js';
import { ConfigRecorder } from '../config-sets/recorder.service.js';
import type { Db } from '../database/db.js';
import {
  auditLog,
  transferLinks,
  userIdentities,
  users,
} from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { withOrg } from '../tenancy/tenant.js';
import { normalizeEmail } from '../users/normalize-email.js';
import {
  CLONE_FORMAT_VERSION,
  CloneFileError,
  decodeClone,
  encodeClone,
  type CloneManifest,
  type CloneMode,
  type ClonePayload,
} from './clone-file.js';
import { CLONE_TABLES } from './clone-tables.js';

type Row = Record<string, unknown>;

export interface ExportOptions {
  mode: CloneMode;
  /** "Copy to test" only: also blank ticket text and leave attachments out. */
  maskText: boolean;
}

export interface RestoreOptions {
  name: string;
  trust: boolean;
  /** Who signs in to a test copy, whose people all arrive without passwords. */
  admin?: { name: string; email: string; password: string };
}

export interface CloneReport {
  organisationId: string;
  name: string;
  mode: CloneMode;
  masked: boolean;
  counts: Record<string, number>;
  files: number;
  notes: string[];
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const NIL = '00000000-0000-0000-0000-000000000000';

/** Replaces every string inside a value, however deep. */
function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]),
    );
  return value;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Cloning: a whole workspace, data and all, to a file, and from a file into a new workspace.
 * See docs/design/instance-transfer.md for the modes. Rows keep their content but get new ids;
 * every id anywhere in the data (columns, JSON, text such as sent-email keys) is rewritten
 * through one map. Ids are random UUIDs, so a match is never a coincidence.
 */
@Injectable()
export class CloneService {
  private readonly logger = new Logger(CloneService.name);

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly disk: StorageDisk,
    private readonly hasher: PasswordHasher,
    private readonly recorder: ConfigRecorder,
    private readonly access: AccessService,
    private readonly fields: FieldsService,
  ) {}

  /** What this instance can do: moving needs TRANSFER_KEY; agent keys need SECRETS_KEY. */
  status() {
    return {
      transferKey: !!transferKey(),
      secretsKey: !!process.env.SECRETS_KEY,
      signupOpen: process.env.SIGNUP_OPEN !== 'false',
    };
  }

  // ——— Export ———

  async export(
    actorId: string,
    org: string,
    options: ExportOptions,
  ): Promise<{ filename: string; bytes: Buffer; manifest: CloneManifest }> {
    if (options.mode === 'move' && !transferKey()) {
      throw new BadRequestException(
        'Moving a workspace carries everyone’s passwords, so the file must be encrypted: set TRANSFER_KEY on both instances first.',
      );
    }
    const test = options.mode === 'test';
    const tables: Record<string, Row[]> = {};
    for (const t of CLONE_TABLES) {
      if (t.credentials && test) continue;
      const rows = await this.db
        .select()
        .from(t.table)
        .where(t.where(this.db, org));
      tables[t.name] = JSON.parse(JSON.stringify(rows)) as Row[];
    }
    const [orgRow] = tables.organisations;
    if (!orgRow) throw new BadRequestException('Workspace not found');

    // AI provider keys are encrypted with this instance's SECRETS_KEY: they travel as plain text
    // inside the encrypted file and are encrypted again with the target's key.
    for (const agent of tables.ai_agents) {
      const stored = agent.apiKeyEncrypted as string;
      delete agent.apiKeyEncrypted;
      if (test) continue;
      try {
        agent.apiKey = decryptSecret(stored);
      } catch {
        agent.apiKey = null;
      }
    }
    if (test) this.mask(tables, options.maskText);

    const files: Record<string, string> = {};
    const keys = [
      ...tables.attachments.map((a) => a.storageKey as string),
      ...(orgRow.logoKey ? [orgRow.logoKey as string] : []),
    ];
    for (const key of keys) {
      try {
        files[key] = (await this.disk.getBuffer(key)).toString('base64');
      } catch {
        this.logger.warn(`Clone export: file ${key} is missing from storage`);
      }
    }

    const manifest: CloneManifest = {
      format: 'flowdesk-clone',
      version: CLONE_FORMAT_VERSION,
      schema: await this.schemaVersion(),
      mode: options.mode,
      masked: test,
      maskedText: test && options.maskText,
      sourceInstance: await this.recorder.instance(),
      sourceName: appUrl(),
      organisation: orgRow.name as string,
      exported: new Date().toISOString(),
      counts: Object.fromEntries(
        Object.entries(tables).map(([k, v]) => [k, v.length]),
      ),
      files: Object.keys(files).length,
    };
    const { bytes } = encodeClone({ manifest, tables, files });
    await this.db
      .insert(auditLog)
      .values({
        orgId: org,
        entityType: 'organisation',
        entityId: org,
        actorId,
        action: 'cloned_out',
        changes: { clone: { from: null, to: test ? 'copy to test' : 'move' } },
      });
    const slug =
      String(orgRow.name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'workspace';
    return {
      filename: `${slug}-${test ? 'test-copy' : 'move'}-${manifest.exported.slice(0, 10)}.flowdesk-clone`,
      bytes,
      manifest,
    };
  }

  /**
   * "Copy to test": people become Person 1, 2, ... with example.invalid emails, everywhere their
   * names and emails appear (ticket text and history included), and lose their passwords.
   */
  private mask(tables: Record<string, Row[]>, maskText: boolean) {
    const people = [...tables.users].sort((a, b) =>
      String(a.createdAt).localeCompare(String(b.createdAt)),
    );
    const swaps: [string, string][] = [];
    people.forEach((u, i) => {
      const name = `Person ${i + 1}`;
      const email = `person${i + 1}@example.invalid`;
      if (String(u.name).trim().length >= 3)
        swaps.push([String(u.name).trim(), name]);
      swaps.push([String(u.email), email]);
      Object.assign(u, { name, email, passwordHash: null, custom: {} });
    });
    swaps.sort((a, b) => b[0].length - a[0].length);
    const lookup = new Map(swaps.map(([from, to]) => [from.toLowerCase(), to]));
    const pattern = swaps.length
      ? new RegExp(swaps.map(([from]) => escape(from)).join('|'), 'gi')
      : null;
    if (pattern) {
      for (const [name, rows] of Object.entries(tables)) {
        if (name === 'users') continue;
        tables[name] = rows.map(
          (r) =>
            mapStrings(r, (s) =>
              s.replace(pattern, (m) => lookup.get(m.toLowerCase()) ?? m),
            ) as Row,
        );
      }
    }
    if (maskText) {
      for (const t of tables.tickets)
        Object.assign(t, {
          title: `Ticket ${String(t.number)}`,
          description: '',
          formData: {},
        });
      for (const s of tables.subtasks)
        Object.assign(s, { title: `Subtask ${String(s.number)}`, description: '' });
      for (const c of tables.ticket_comments) c.body = '(masked)';
      // A file's content can't be masked: leave them out.
      tables.attachments = [];
    }
  }

  // ——— Restore ———

  async restore(
    actorId: string,
    bytes: Buffer,
    options: RestoreOptions,
  ): Promise<CloneReport> {
    let payload: ClonePayload;
    let encrypted: boolean;
    try {
      ({ payload, encrypted } = decodeClone(bytes));
    } catch (e) {
      if (e instanceof CloneFileError) throw new BadRequestException(e.message);
      throw e;
    }
    const { manifest, tables } = payload;
    if (!encrypted && !options.trust) {
      throw new BadRequestException(
        'This clone isn’t encrypted with this instance’s transfer key, so FlowDesk can’t tell whether it was edited. Restore it only if you trust where it came from.',
      );
    }
    if (manifest.schema > (await this.schemaVersion()))
      throw new BadRequestException(
        'This clone comes from a newer FlowDesk. Update this instance first.',
      );
    const test = manifest.mode === 'test';
    if (test && !options.admin)
      throw new BadRequestException(
        'A test copy’s people have no passwords: say who signs in to it.',
      );
    const notes: string[] = [];
    const [me] = await this.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, actorId));
    const restorer = me?.email ?? actorId;

    // New ids for every row that has one, and for the workspace.
    const ids = new Map<string, string>();
    for (const t of CLONE_TABLES) {
      const idCol = getTableColumns(t.table).id;
      if (!idCol || idCol.getSQLType() !== 'uuid') continue;
      for (const r of tables[t.name] ?? [])
        if (typeof r.id === 'string') ids.set(r.id.toLowerCase(), randomUUID());
    }
    const sourceOrg = tables.organisations?.[0]?.id as string | undefined;
    if (!sourceOrg || tables.organisations.length !== 1)
      throw new BadRequestException('This clone has no workspace in it');
    const newOrg = ids.get(sourceOrg.toLowerCase())!;
    const remap = (s: string) =>
      s.replace(UUID, (m) => (m === NIL ? m : (ids.get(m.toLowerCase()) ?? m)));

    // People keep their emails when moving, so they must be new to this instance.
    const tag = randomBytes(3).toString('hex');
    const people = tables.users ?? [];
    if (test) {
      for (const u of people) {
        const masked = /^(.+)@example\.invalid$/i.exec(String(u.email));
        u.email = `${masked ? masked[1] : `person-${randomBytes(3).toString('hex')}`}.${tag}@example.invalid`;
      }
    }
    const emails = people.map((u) => normalizeEmail(String(u.email)));
    const adminEmail = options.admin
      ? normalizeEmail(options.admin.email)
      : null;
    const wanted = [...emails, ...(adminEmail ? [adminEmail] : [])];
    const taken = wanted.length
      ? await this.db
          .select({ email: users.email })
          .from(users)
          .where(inArray(users.email, wanted))
      : [];
    if (taken.length) {
      const list = taken
        .slice(0, 5)
        .map((t) => t.email)
        .join(', ');
      throw new ConflictException(
        test
          ? `${list} already has an account here: sign in to the copy with another email.`
          : `${taken.length} of these people already have accounts on this instance (${list}${taken.length > 5 ? ', …' : ''}). Move the workspace to an instance they aren’t on, or make a test copy instead.`,
      );
    }
    if (!test && tables.user_identities?.length) {
      const clash = await this.db
        .select({ provider: userIdentities.provider })
        .from(userIdentities)
        .where(
          or(
            ...tables.user_identities.map((i) =>
              and(
                eq(userIdentities.provider, String(i.provider)),
                eq(userIdentities.subject, String(i.subject)),
              ),
            ),
          ),
        );
      if (clash.length)
        throw new ConflictException(
          'Some of these people’s single sign-on accounts are already linked to people on this instance.',
        );
    }

    // Files first, under new keys; removed again if the rows can't be written.
    const written: string[] = [];
    const fileKey = new Map<string, string>();
    const putFile = async (oldKey: string) => {
      const data = payload.files[oldKey];
      if (data === undefined) return null;
      const key = `clone-${randomUUID()}${extname(oldKey).slice(0, 10)}`;
      await this.disk.put(key, Buffer.from(data, 'base64'));
      written.push(key);
      fileKey.set(oldKey, key);
      return key;
    };

    try {
      const counts: Record<string, number> = {};
      await this.db.transaction(async (tx) => {
        for (const t of CLONE_TABLES) {
          let rows = tables[t.name] ?? [];
          if (t.credentials && test) rows = [];
          const prepared: Row[] = [];
          for (const raw of rows) {
            const row = mapStrings(raw, remap) as Row;
            const keep = await this.adjust(t.name, row, {
              test,
              name: options.name,
              newOrg,
              putFile,
              notes,
            });
            if (!keep) continue;
            for (const col of t.generated ?? []) delete row[col];
            prepared.push(this.revive(t.table, row));
          }
          const clean = this.dropDangling(t.table, prepared, ids);
          await this.insert(tx, t.table, clean);
          counts[t.name] = clean.length;
        }
        if (test && options.admin) {
          await tx.insert(users).values({
            orgId: newOrg,
            email: adminEmail!,
            name: options.admin.name.trim(),
            roles: ['admin', 'manager', 'agent'],
            emailVerified: true,
            passwordHash: await this.hasher.hash(options.admin.password),
          });
        }
        await tx.insert(auditLog).values({
          orgId: newOrg,
          entityType: 'organisation',
          entityId: newOrg,
          actorId: null,
          action: 'cloned_in',
          changes: {
            clone: {
              from: `${manifest.organisation} on ${manifest.sourceName}`,
              to: options.name,
            },
            restoredBy: { from: null, to: restorer },
          },
        });
      });

      // So config sets moved here later from the source find these records.
      await withOrg(newOrg, async () => {
        for (const table of CONFIG_TABLES) {
          for (const raw of tables[table] ?? []) {
            const sourceId =
              table === 'list_layouts' ? String(raw.list) : String(raw.id);
            const targetId =
              table === 'list_layouts'
                ? sourceId
                : ids.get(sourceId.toLowerCase());
            if (!targetId) continue;
            const snap = await ADAPTERS[table as ConfigTable].snapshot(
              this.db,
              targetId,
            );
            if (!snap) continue;
            await this.db
              .insert(transferLinks)
              .values({
                orgId: newOrg,
                table,
                sourceInstance: manifest.sourceInstance,
                sourceId,
                targetId,
                lastHash: hashOf(snap.data),
              })
              .onConflictDoNothing();
          }
        }
      });
      await this.access.reload();
      await this.fields.reload();
      if (test)
        notes.push(
          'Everyone arrived without a password and switched off; sign in with the admin you named, then switch people on as needed.',
        );
      return {
        organisationId: newOrg,
        name: options.name,
        mode: manifest.mode,
        masked: manifest.masked,
        counts,
        files: written.length,
        notes,
      };
    } catch (e) {
      if (written.length)
        await this.disk.delete(written).catch(() => undefined);
      throw e;
    }
  }

  /** Per-table rules on the way in. Returns false to leave the row out. */
  private async adjust(
    table: string,
    row: Row,
    ctx: {
      test: boolean;
      name: string;
      newOrg: string;
      putFile: (key: string) => Promise<string | null>;
      notes: string[];
    },
  ): Promise<boolean> {
    switch (table) {
      case 'organisations':
        row.name = ctx.name;
        row.createdAt = row.updatedAt = new Date().toISOString();
        row.logoKey = row.logoKey
          ? await ctx.putFile(row.logoKey as string)
          : null;
        return true;
      case 'users':
        if (ctx.test)
          Object.assign(row, {
            passwordHash: null,
            active: false,
            emailVerified: false,
            passwordChangeRequired: false,
            availability: 'offline',
          });
        return true;
      case 'ai_agents': {
        const key = row.apiKey;
        delete row.apiKey;
        row.apiKeyEncrypted = '';
        if (ctx.test || typeof key !== 'string' || !key) {
          Object.assign(row, { enabled: false, apiKeyHint: '' });
          return true;
        }
        try {
          row.apiKeyEncrypted = encryptSecret(key);
        } catch {
          Object.assign(row, { enabled: false });
          if (!ctx.notes.some((n) => n.startsWith('AI agents')))
            ctx.notes.push(
              'AI agents arrived switched off: set SECRETS_KEY here and enter their keys again.',
            );
        }
        return true;
      }
      case 'attachments': {
        const key = await ctx.putFile(String(row.storageKey));
        if (!key) return false;
        row.storageKey = key;
        return true;
      }
      default:
        return true;
    }
  }

  /** JSON gives dates back as text: turn them into dates for the columns that hold them. */
  private revive(table: PgTable, row: Row) {
    const cols = getTableColumns(table);
    const out: Row = {};
    for (const [key, value] of Object.entries(row)) {
      const col = cols[key];
      if (!col) continue; // a column this FlowDesk doesn't have
      out[key] =
        col.dataType === 'date' && typeof value === 'string'
          ? new Date(value)
          : value;
    }
    return out;
  }

  /**
   * A reference to a row that isn't in the clone (say, someone in another workspace): cleared
   * where the column allows it, else the row is left out.
   */
  private dropDangling(table: PgTable, rows: Row[], ids: Map<string, string>) {
    const known = new Set(ids.values());
    const cols = getTableColumns(table);
    const refs = getTableConfig(table).foreignKeys.flatMap((fk) =>
      fk
        .reference()
        .columns.map((c) =>
          Object.entries(cols).find(([, col]) => col.name === c.name)!,
        ),
    );
    return rows.filter((row) => {
      for (const [key, col] of refs) {
        const value = row[key];
        if (typeof value !== 'string' || known.has(value)) continue;
        if (col.notNull) return false;
        row[key] = null;
      }
      return true;
    });
  }

  private async insert(tx: Pick<Db, 'insert'>, table: PgTable, rows: Row[]) {
    if (!rows.length) return;
    const columns = Object.keys(getTableColumns(table)).length;
    const size = Math.max(1, Math.floor(30_000 / columns));
    for (let i = 0; i < rows.length; i += size)
      await tx.insert(table).values(rows.slice(i, i + size) as never);
  }

  private async schemaVersion() {
    const { rows } = await this.db.execute<{ n: number }>(
      sql`select count(*)::int as n from drizzle.__drizzle_migrations`,
    );
    return rows[0]?.n ?? 0;
  }
}
