import { randomBytes, randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { StorageDisk } from '@nestjs/storage';
import { and, eq, getTableColumns, inArray, ne, or, sql } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { AccessService } from '../access/access.service.js';
import { SIGN_UP_CLOSED, signUpOpen } from '../organisations/sign-up.js';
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
  organisations,
  transferLinks,
  userIdentities,
  users,
  type RuleActions,
} from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { withOrg } from '../tenancy/tenant.js';
import { normalizeEmail } from '../users/normalize-email.js';
import {
  backupKey,
  CLONE_FORMAT_VERSION,
  CloneFileError,
  decodeClone,
  encodeClone,
  MAX_CLONE_BYTES,
  oneCopyAtATime,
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

/** Where and how a clone's rows are written (see CloneService.load). */
export interface LoadTarget {
  /** The workspace the rows go into: a new id, or the workspace being refreshed. */
  org: string;
  /** Refreshing: the workspace row is updated rather than made. */
  existing: boolean;
  /** Undo: rows keep the ids they have in the file. */
  sameIds: boolean;
  /**
   * People already here who stay, by their id in the file (lower case) and their id here. Their
   * rows in the file aren't written: they keep their own account, settings and sign-ins.
   */
  people: Map<string, string>;
  /** The last word on the workspace row (its name, a kept logo...), over the file's values. */
  orgPatch: Row;
  /** Agent keys the workspace keeps, by "provider:name". */
  agentKeys: Map<string, Row>;
  /** Files written so far, removed by the caller if the transaction fails. */
  written: string[];
  notes: string[];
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
      /** Refreshing needs one: the backup taken first is encrypted with it. */
      backupKey: !!backupKey(),
      secretsKey: !!process.env.SECRETS_KEY,
      signupOpen: signUpOpen(),
    };
  }

  // ——— Export ———

  /**
   * A workspace's rows and files, as a clone holds them. `db` may be a transaction, so a backup
   * sees exactly what the refresh replaces.
   */
  async collect(
    org: string,
    options: ExportOptions,
    db: Db = this.db,
  ): Promise<ClonePayload> {
    const test = options.mode === 'test';
    const tables: Record<string, Row[]> = {};
    for (const t of CLONE_TABLES) {
      if (t.credentials && test) continue;
      const rows = await db.select().from(t.table).where(t.where(db, org));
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
    return { manifest, tables, files };
  }

  /** `pullKey` is the one another FlowDesk used, when it wasn't downloaded by hand. */
  export(
    actorId: string,
    org: string,
    options: ExportOptions,
    pullKey?: string,
  ) {
    return oneCopyAtATime(() => this.exportNow(actorId, org, options, pullKey));
  }

  private async exportNow(
    actorId: string,
    org: string,
    options: ExportOptions,
    pullKey?: string,
  ): Promise<{ filename: string; bytes: Buffer; manifest: CloneManifest }> {
    if (options.mode === 'move' && !transferKey()) {
      throw new BadRequestException(
        'Moving a workspace carries everyone’s passwords, so the file must be encrypted: set TRANSFER_KEY on both instances first.',
      );
    }
    const test = options.mode === 'test';
    const payload = await this.collect(org, options);
    const { manifest } = payload;
    const { bytes } = encodeClone(payload);
    if (bytes.length > MAX_CLONE_BYTES)
      throw new BadRequestException(
        'This workspace is too big to copy: the file would be over 100 MB',
      );
    await this.db.insert(auditLog).values({
      orgId: org,
      entityType: 'organisation',
      entityId: org,
      actorId,
      action: 'cloned_out',
      changes: {
        clone: { from: null, to: test ? 'copy to test' : 'move' },
        ...(pullKey && { pullKey: { from: null, to: pullKey } }),
      },
    });
    const slug =
      manifest.organisation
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
    // Customers' people too, and what was noted about them. One erased has nothing left to mask.
    tables.contacts.forEach((c, i) => {
      if (c.erasedAt) return;
      const name = `Contact ${i + 1}`;
      const email = `contact${i + 1}@example.invalid`;
      if (String(c.name).trim().length >= 3)
        swaps.push([String(c.name).trim(), name]);
      if (c.email) swaps.push([String(c.email), email]);
      Object.assign(c, {
        name,
        email: c.email ? email : null,
        phone: '',
        notes: '',
        custom: {},
      });
    });
    // Nobody pays a test copy.
    for (const o of tables.organisations) o.billing = {};
    for (const d of tables.sales_documents) Object.assign(d.customer as object, { attention: '', email: '' });
    // A payment's reference can name whoever paid.
    for (const p of tables.sales_payments) p.reference = '';
    // Their old phone numbers and notes are in the history as well: it keeps that they changed.
    for (const a of tables.audit_log)
      if (a.entityType === 'contact') a.changes = null;
    swaps.sort((a, b) => b[0].length - a[0].length);
    const lookup = new Map(swaps.map(([from, to]) => [from.toLowerCase(), to]));
    const pattern = swaps.length
      ? new RegExp(swaps.map(([from]) => escape(from)).join('|'), 'gi')
      : null;
    if (pattern) {
      for (const [name, rows] of Object.entries(tables)) {
        if (name === 'users' || name === 'contacts') continue;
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
        Object.assign(s, {
          title: `Subtask ${String(s.number)}`,
          description: '',
        });
      for (const p of tables.problems)
        Object.assign(p, {
          title: `Problem ${String(p.number)}`,
          description: '',
          rootCause: '',
          workaround: '',
        });
      for (const c of tables.changes)
        Object.assign(c, {
          title: `Change ${String(c.number)}`,
          description: '',
          implementationPlan: '',
          backoutPlan: '',
          testPlan: '',
          overrideReason: null,
          closeNote: null,
        });
      for (const a of tables.assets)
        Object.assign(a, {
          name: `Asset ${String(a.tag)}`,
          serial: '',
          location: '',
          description: '',
          attributes: {},
        });
      for (const c of tables.companies)
        Object.assign(c, {
          name: `Company ${String(c.number)}`,
          website: '',
          domains: [],
          industry: '',
          address: '',
          description: '',
        });
      for (const d of tables.deals)
        Object.assign(d, {
          title: `Deal ${String(d.number)}`,
          description: '',
          lostReason: d.lostReason ? '(masked)' : '',
        });
      for (const d of tables.sales_documents)
        Object.assign(d, {
          title: `${String(d.kind)} ${String(d.number ?? '')}`.trim(),
          customer: { name: 'Customer', address: '', gstin: '', state: (d.customer as { state: string }).state, attention: '', email: '' },
          lines: (d.lines as object[]).map((l) => ({ ...l, description: '(masked)' })),
          terms: '',
          cancelReason: d.cancelReason ? '(masked)' : '',
        });
      for (const a of tables.activities)
        Object.assign(a, { title: `Activity: ${String(a.kind)}`, notes: '', customerNote: '' });
      // What companies were called is in the history too: theirs, and that of tickets and assets.
      for (const a of tables.audit_log) {
        const changes = a.changes as Record<string, unknown> | null;
        if (a.entityType && ['company', 'deal', 'quote', 'invoice'].includes(String(a.entityType)))
          a.changes = null;
        else
          for (const key of ['company', 'companies'])
            if (changes?.[key]) changes[key] = { from: null, to: '(masked)' };
      }
      for (const c of tables.contacts) c.jobTitle = '';
      for (const c of tables.ticket_comments) c.body = '(masked)';
      for (const t of tables.time_entries) t.note = '';
      for (const n of tables.status_notices) n.title = 'Notice';
      for (const u of tables.notice_updates) u.body = '(masked)';
      // A file's content can't be masked: leave them out.
      tables.attachments = [];
    }
  }

  // ——— Restore ———

  /** Opens an uploaded clone and checks it may be loaded here. */
  async open(bytes: Buffer, trust: boolean): Promise<ClonePayload> {
    let payload: ClonePayload;
    let encrypted: boolean;
    try {
      ({ payload, encrypted } = decodeClone(bytes));
    } catch (e) {
      if (e instanceof CloneFileError) throw new BadRequestException(e.message);
      throw e;
    }
    if (!encrypted && !trust) {
      throw new BadRequestException(
        'This clone isn’t encrypted with this instance’s transfer key, so FlowDesk can’t tell whether it was edited. Restore it only if you trust where it came from.',
      );
    }
    if (payload.manifest.schema > (await this.schemaVersion()))
      throw new BadRequestException(
        'This clone comes from a newer FlowDesk. Update this instance first.',
      );
    if (payload.tables.organisations?.length !== 1)
      throw new BadRequestException('This clone has no workspace in it');
    return payload;
  }

  /**
   * A test copy's people get emails no one can have (person3.a1b2c3@example.invalid); moved
   * people keep theirs, so no one outside `org` (the workspace being refreshed) may have them.
   */
  async checkPeople(
    payload: ClonePayload,
    extra: string[],
    org: string | null,
    keptEmails = new Set<string>(),
  ) {
    const { tables } = payload;
    const test = payload.manifest.mode === 'test';
    const tag = randomBytes(3).toString('hex');
    const people = tables.users ?? [];
    if (test) {
      for (const u of people) {
        const masked = /^(.+)@example\.invalid$/i.exec(String(u.email));
        u.email = `${masked ? masked[1] : `person-${randomBytes(3).toString('hex')}`}.${tag}@example.invalid`;
      }
    }
    const wanted = [
      ...people.map((u) => normalizeEmail(String(u.email))),
      ...extra,
    ].filter((e) => !keptEmails.has(e));
    const taken = wanted.length
      ? await this.db
          .select({ email: users.email })
          .from(users)
          .where(
            org
              ? and(inArray(users.email, wanted), ne(users.orgId, org))
              : inArray(users.email, wanted),
          )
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
        .innerJoin(users, eq(users.id, userIdentities.userId))
        .where(
          and(
            or(
              ...tables.user_identities.map((i) =>
                and(
                  eq(userIdentities.provider, String(i.provider)),
                  eq(userIdentities.subject, String(i.subject)),
                ),
              ),
            ),
            org ? ne(users.orgId, org) : undefined,
          ),
        );
      if (clash.length)
        throw new ConflictException(
          'Some of these people’s single sign-on accounts are already linked to people on this instance.',
        );
    }
  }

  /** A restore makes a new workspace, as signing up does: closed for one, closed for both. */
  checkMayMake() {
    if (!signUpOpen()) throw new ForbiddenException(SIGN_UP_CLOSED);
  }

  restore(actorId: string, bytes: Buffer, options: RestoreOptions) {
    return oneCopyAtATime(() => this.restoreNow(actorId, bytes, options));
  }

  private async restoreNow(
    actorId: string,
    bytes: Buffer,
    options: RestoreOptions,
  ): Promise<CloneReport> {
    this.checkMayMake();
    const payload = await this.open(bytes, options.trust);
    const { manifest } = payload;
    const test = manifest.mode === 'test';
    if (test && !options.admin)
      throw new BadRequestException(
        'A test copy’s people have no passwords: say who signs in to it.',
      );
    const adminEmail = options.admin
      ? normalizeEmail(options.admin.email)
      : null;
    await this.checkPeople(payload, adminEmail ? [adminEmail] : [], null);
    const restorer = await this.emailOf(actorId);
    const notes: string[] = [];
    const newOrg = randomUUID();
    const written: string[] = [];
    try {
      let counts: Record<string, number> = {};
      let ids = new Map<string, string>();
      await this.db.transaction(async (tx) => {
        ({ counts, ids } = await this.load(tx, payload, {
          org: newOrg,
          existing: false,
          sameIds: false,
          people: new Map(),
          orgPatch: { name: options.name },
          agentKeys: new Map(),
          written,
          notes,
        }));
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
      await this.afterLoad(newOrg, payload, ids);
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

  async emailOf(userId: string) {
    const [me] = await this.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId));
    return me?.email ?? userId;
  }

  /**
   * Writes a clone's rows into a workspace, inside the caller's transaction: every row gets a
   * new id (or keeps its own, for an undo), and every id anywhere in the data is rewritten.
   */
  async load(
    tx: Db,
    payload: ClonePayload,
    target: LoadTarget,
  ): Promise<{ counts: Record<string, number>; ids: Map<string, string> }> {
    const { tables } = payload;
    const test = payload.manifest.mode === 'test';
    const ids = new Map<string, string>();
    for (const t of CLONE_TABLES) {
      const idCol = getTableColumns(t.table).id;
      if (!idCol || idCol.getSQLType() !== 'uuid') continue;
      for (const r of tables[t.name] ?? [])
        if (typeof r.id === 'string')
          ids.set(
            r.id.toLowerCase(),
            target.sameIds ? r.id.toLowerCase() : randomUUID(),
          );
    }
    const sourceOrg = String(tables.organisations[0].id).toLowerCase();
    ids.set(sourceOrg, target.org);
    for (const [from, to] of target.people) ids.set(from, to);
    const kept = new Set(target.people.values());
    const remap = (s: string) =>
      s.replace(UUID, (m) => (m === NIL ? m : (ids.get(m.toLowerCase()) ?? m)));

    const putFile = async (oldKey: string) => {
      const data = payload.files[oldKey];
      if (data === undefined) return null;
      const key = `clone-${randomUUID()}${extname(oldKey).slice(0, 10)}`;
      await this.disk.put(key, Buffer.from(data, 'base64'));
      target.written.push(key);
      return key;
    };

    const counts: Record<string, number> = {};
    for (const t of CLONE_TABLES) {
      let rows = tables[t.name] ?? [];
      if (t.credentials && test) rows = [];
      const personKey = t.person
        ? Object.entries(getTableColumns(t.table)).find(
            ([, c]) => c === t.person,
          )![0]
        : null;
      const prepared: Row[] = [];
      for (const raw of rows) {
        const row = mapStrings(raw, remap) as Row;
        // The people who stay keep their own account, settings and sign-ins.
        if (personKey && kept.has(String(row[personKey]))) continue;
        const keep = await this.adjust(t.name, row, {
          test,
          existing: target.existing,
          undo: target.sameIds,
          orgPatch: target.orgPatch,
          agentKeys: target.agentKeys,
          putFile,
          notes: target.notes,
        });
        if (!keep) continue;
        for (const col of t.generated ?? []) delete row[col];
        prepared.push(this.revive(t.table, row));
      }
      if (t.name === 'organisations' && target.existing) {
        const { id: _id, ...values } = prepared[0];
        await tx
          .update(organisations)
          .set(values as never)
          .where(eq(organisations.id, target.org));
        counts[t.name] = 1;
        continue;
      }
      const clean = this.dropDangling(t.table, prepared, ids, kept);
      await this.insert(tx, t.table, clean);
      counts[t.name] = clean.length;
    }
    return { counts, ids };
  }

  /** So config sets moved here later from the source find these records; and fresh caches. */
  async afterLoad(
    org: string,
    payload: ClonePayload,
    ids?: Map<string, string>,
  ) {
    const { tables, manifest } = payload;
    ids ??= new Map();
    await withOrg(org, async () => {
      for (const table of CONFIG_TABLES) {
        for (const raw of tables[table] ?? []) {
          const sourceId =
            table === 'list_layouts' ? String(raw.list) : String(raw.id);
          const targetId =
            table === 'list_layouts'
              ? sourceId
              : (ids.get(sourceId.toLowerCase()) ?? null);
          if (!targetId) continue;
          const snap = await ADAPTERS[table as ConfigTable].snapshot(
            this.db,
            targetId,
          );
          if (!snap) continue;
          await this.db
            .insert(transferLinks)
            .values({
              orgId: org,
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
    await this.reloadCaches();
  }

  /** Access rules and fields are cached per workspace: a clone changes both. */
  async reloadCaches() {
    await this.access.reload();
    await this.fields.reload();
  }

  /** Per-table rules on the way in. Returns false to leave the row out. */
  private async adjust(
    table: string,
    row: Row,
    ctx: {
      test: boolean;
      existing: boolean;
      /** A backup put back where it came from. */
      undo: boolean;
      orgPatch: Row;
      agentKeys: Map<string, Row>;
      putFile: (key: string) => Promise<string | null>;
      notes: string[];
    },
  ): Promise<boolean> {
    switch (table) {
      case 'organisations': {
        const now = new Date().toISOString();
        if (!ctx.existing) row.createdAt = now;
        row.updatedAt = now;
        // Employee records stay where they were: whoever wants them here turns them on.
        if (!ctx.undo) {
          Object.assign(row, { hrEnabled: false, employeeCounter: 1000 });
          // What a workspace may use is the operator's to say here, never the file's.
          delete row.plan;
          delete row.rateLimits;
          // Nobody's authenticator comes along, so nobody could pass a rule that asks for one.
          row.twoStep = 'optional';
        }
        // A kept logo stays where it is; else the clone's comes in under a new key.
        if (!('logoKey' in ctx.orgPatch))
          row.logoKey = row.logoKey
            ? await ctx.putFile(row.logoKey as string)
            : null;
        Object.assign(row, ctx.orgPatch);
        return true;
      }
      case 'users':
        // The HR role is given by HR here, and never arrives in a file.
        if (!ctx.undo && Array.isArray(row.roles)) {
          const roles = row.roles.filter((r) => r !== 'hr');
          row.roles = roles.length ? roles : ['requester'];
        }
        if (ctx.test)
          Object.assign(row, {
            passwordHash: null,
            active: false,
            emailVerified: false,
            passwordChangeRequired: false,
            availability: 'offline',
          });
        return true;
      case 'mfa_authenticators':
      case 'mfa_recovery_codes':
        // Sealed for the account they were made for, on the server they were made on: carried over, they'd lock its owner out.
        return ctx.undo;
      case 'saved_reports':
        if (!ctx.undo && row.nextRunAt) {
          if (!ctx.notes.some((n) => n.startsWith('Reports'))) ctx.notes.push('Reports arrived without their emails: save a report’s schedule again to send it from here.');
          Object.assign(row, { nextRunAt: null, schedule: null });
        }
        return true;
      case 'notification_rules':
        // They take note of what's here before they tell anyone. A copy's email nobody until an admin there turns them on.
        Object.assign(row, { startedAt: null, tellExisting: false, runAsId: null, lastSentAt: null, lastError: null });
        // REST requests hold another system's keys and aren't copied, so a rule can't send one here.
        if ((row.actions as RuleActions).request) {
          row.actions = { ...(row.actions as RuleActions), request: null };
          if (!ctx.notes.some((n) => n.startsWith('REST requests'))) ctx.notes.push('REST requests weren’t copied: make the ones you need again, and choose them in the rules that send them.');
        }
        if (!ctx.undo) {
          if (row.active && !ctx.notes.some((n) => n.startsWith('Automation rules')))
            ctx.notes.push('Automation rules arrived switched off: turn on the ones you want here.');
          row.active = false;
        }
        return true;
      case 'ai_agents': {
        const key = row.apiKey;
        delete row.apiKey;
        row.apiKeyEncrypted = '';
        // A refreshed workspace may keep its own key for an agent of the same name and provider.
        const own = ctx.agentKeys.get(
          `${String(row.provider)}:${String(row.name)}`,
        );
        if (own) {
          Object.assign(row, own);
          return true;
        }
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
  private dropDangling(
    table: PgTable,
    rows: Row[],
    ids: Map<string, string>,
    kept: Set<string>,
  ) {
    const known = new Set([...ids.values(), ...kept]);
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
