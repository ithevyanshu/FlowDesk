// One adapter per setup table: how a row becomes a portable snapshot (references by name or email,
// never by id), how the same record is found on another instance, and how a snapshot is written,
// removed, and put back as it was. Config sets record, preview, commit and back out through these.
import { createHash } from 'node:crypto';
import {
  and,
  asc,
  eq,
  getTableColumns,
  inArray,
  isNull,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Db } from '../database/db.js';
import {
  ACCESS_TABLES,
  ACL_CONDITIONS,
  ACL_OPERATIONS,
  aclRules,
  businessCalendars,
  catalogItemApprovers,
  catalogItems,
  categories,
  companies,
  CUSTOM_FIELD_TYPES,
  groups,
  listLayouts,
  menuSections,
  notificationMatches,
  notificationRules,
  PRIORITIES,
  INSIDE_ROLES,
  restMethods,
  restRequests,
  slaPolicies,
  tableFields,
  TICKET_TYPES,
  topics,
  users,
  VISIBILITIES,
  type CatalogField,
  type RuleRecipients,
  type RuleRequest,
  type TopicFlow,
} from '../database/schema.js';
import { formFieldsSchema } from '../catalog/catalog.schemas.js';
import { checkOverlap } from '../sla/overlap.js';
import { inOrg, orgId } from '../tenancy/tenant.js';
import { flowSchema } from '../topics/topics.schemas.js';
import { actionFields, requestFields, ruleFields, ruleProblem, ruleSchema } from '../notification-rules/rules.schemas.js';
import { menuSectionSchema } from '../menu/menu.schemas.js';

/** A database or a transaction: adapters work in either. */
export type Tx = Pick<
  Db,
  'select' | 'insert' | 'update' | 'delete' | 'execute'
>;

export const CONFIG_TABLES = [
  'groups',
  'categories',
  'catalog_items',
  'sla_policies',
  'table_fields',
  'acl_rules',
  'list_layouts',
  'topics',
  'menu_sections',
  'notification_rules',
] as const;
export type ConfigTable = (typeof CONFIG_TABLES)[number];

export interface Snapshot {
  name: string;
  key: string;
  data: Record<string, unknown>;
}

/** Something a snapshot points at, by name: it must exist on the target, or come in the same set. */
export interface Ref {
  kind:
    | 'groups'
    | 'categories'
    | 'catalog_items'
    | 'users'
    | 'calendars'
    | 'rest_methods'
    | 'companies';
  name: string;
}

export interface Adapter {
  table: ConfigTable;
  label: string;
  /** Commit order: what others point at goes first. */
  order: number;
  schema: z.ZodType<Record<string, unknown>>;
  snapshot(tx: Tx, id: string): Promise<Snapshot | null>;
  findByKey(tx: Tx, key: string): Promise<string | null>;
  refs(data: Record<string, unknown>): Ref[];
  /** Inserts (no target) or updates the target; returns its id. */
  write(
    tx: Tx,
    data: Record<string, unknown>,
    targetId: string | null,
  ): Promise<string>;
  remove(tx: Tx, id: string): Promise<void>;
  raw(tx: Tx, id: string): Promise<Record<string, unknown> | null>;
  restore(
    tx: Tx,
    id: string,
    before: Record<string, unknown> | null,
  ): Promise<void>;
}

/** JSON with keys in order, so the same data always hashes the same. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return `{${Object.keys(value)
      .sort()
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`,
      )
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export const hashOf = (data: unknown) =>
  createHash('sha256').update(canonical(data)).digest('hex');

// ——— Lookups by name, inside the transaction, so records made earlier in a commit are found ———

const lower = (col: PgColumn, value: string) =>
  sql`lower(${col}) = lower(${value})`;

async function idByName(
  tx: Tx,
  kind: Ref['kind'],
  name: string | null | undefined,
): Promise<string | null> {
  if (!name) return null;
  if (kind === 'companies') {
    const rows = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(and(inOrg(companies.orgId), lower(companies.name, name)));
    // Two with the same name can't be told apart.
    return rows.length === 1 ? rows[0].id : null;
  }
  if (kind === 'rest_methods') {
    const [row] = await tx
      .select({ id: restMethods.id })
      .from(restMethods)
      .innerJoin(restRequests, eq(restRequests.id, restMethods.requestId))
      .where(and(inOrg(restMethods.orgId), sql`lower(${methodName}) = lower(${name})`));
    return row?.id ?? null;
  }
  const [row] =
    kind === 'groups'
      ? await tx
          .select({ id: groups.id })
          .from(groups)
          .where(and(inOrg(groups.orgId), lower(groups.name, name)))
      : kind === 'categories'
        ? await tx
            .select({ id: categories.id })
            .from(categories)
            .where(and(inOrg(categories.orgId), lower(categories.name, name)))
        : kind === 'catalog_items'
          ? await tx
              .select({ id: catalogItems.id })
              .from(catalogItems)
              .where(
                and(inOrg(catalogItems.orgId), lower(catalogItems.name, name)),
              )
          : kind === 'calendars'
            ? await tx
                .select({ id: businessCalendars.id })
                .from(businessCalendars)
                .where(
                  and(
                    inOrg(businessCalendars.orgId),
                    lower(businessCalendars.name, name),
                  ),
                )
            : await tx
                .select({ id: users.id })
                .from(users)
                .where(
                  and(
                    inOrg(users.orgId),
                    eq(users.email, name.trim().toLowerCase()),
                  ),
                );
  return row?.id ?? null;
}

async function need(
  tx: Tx,
  kind: Ref['kind'],
  name: string | null | undefined,
) {
  if (!name) return null;
  const id = await idByName(tx, kind, name);
  if (!id)
    throw new Error(
      `${kind === 'users' ? 'Nobody' : 'Nothing'} called ${name} here`,
    );
  return id;
}

const methodName = sql<string>`${restRequests.name} || ', ' || ${restMethods.name}`;

async function requestName(tx: Tx, { methodId, ...rest }: RuleRequest) {
  const [row] = await tx
    .select({ name: methodName })
    .from(restMethods)
    .innerJoin(restRequests, eq(restRequests.id, restMethods.requestId))
    .where(and(inOrg(restMethods.orgId), eq(restMethods.id, methodId)));
  return row ? { ...row, ...rest } : null;
}

async function emailOf(tx: Tx, id: string | null) {
  if (!id) return null;
  const [row] = await tx
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, id));
  return row?.email ?? null;
}

async function nameOf(
  tx: Tx,
  table:
    | typeof groups
    | typeof categories
    | typeof catalogItems
    | typeof businessCalendars,
  id: string | null,
) {
  if (!id) return null;
  const [row] = await tx
    .select({ name: table.name })
    .from(table as typeof groups)
    .where(eq(table.id, id));
  return row?.name ?? null;
}

// ——— Raw rows, for backing out: dates come back from JSON as text ———

function revive(table: PgTable, row: Record<string, unknown>) {
  const out = { ...row };
  for (const [key, col] of Object.entries(getTableColumns(table))) {
    if (col.dataType === 'date' && typeof out[key] === 'string')
      out[key] = new Date(out[key]);
  }
  return out;
}

async function rawById(
  tx: Tx,
  table: PgTable & { id: PgColumn; orgId: PgColumn },
  id: string,
) {
  const [row] = await tx
    .select()
    .from(table)
    .where(and(eq(table.id, id), inOrg(table.orgId)));
  return (row as Record<string, unknown> | undefined) ?? null;
}

async function restoreById(
  tx: Tx,
  table: PgTable & { id: PgColumn; orgId: PgColumn },
  id: string,
  before: Record<string, unknown> | null,
) {
  if (!before) {
    await tx.delete(table).where(and(eq(table.id, id), inOrg(table.orgId)));
    return;
  }
  const row = revive(table, before);
  await tx
    .insert(table)
    .values(row)
    .onConflictDoUpdate({ target: table.id, set: row });
}

/** Runs a screen's own validator on incoming data, so a set can't save what the screen would refuse. */
function checked<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const r = schema.safeParse(value);
  if (!r.success)
    throw new Error(
      `${what} isn’t valid here: ${r.error.issues[0]?.message ?? 'check it'}`,
    );
  return r.data;
}

const custom = z.record(z.string().max(60), z.unknown());
const text = (max: number) => z.string().max(max);

// ——— The adapters ———

const groupAdapter: Adapter = {
  table: 'groups',
  label: 'Group',
  order: 1,
  schema: z
    .object({
      name: text(100).min(2),
      description: text(500).nullable(),
      email: z.string().max(320).nullable(),
      manager: z.string().max(320).nullable(),
      custom,
    })
    .strict(),
  async snapshot(tx, id) {
    const [g] = await tx
      .select()
      .from(groups)
      .where(and(eq(groups.id, id), inOrg(groups.orgId)));
    if (!g) return null;
    return {
      name: g.name,
      key: g.name.toLowerCase(),
      data: {
        name: g.name,
        description: g.description,
        email: g.email,
        manager: await emailOf(tx, g.managerId),
        custom: g.custom,
      },
    };
  },
  findByKey: (tx, key) => idByName(tx, 'groups', key),
  refs: (d) =>
    d.manager ? [{ kind: 'users', name: d.manager as string }] : [],
  async write(tx, d, targetId) {
    const values = {
      name: d.name as string,
      description: d.description as string | null,
      email: d.email as string | null,
      managerId: await need(tx, 'users', d.manager as string | null),
      custom: d.custom as Record<string, unknown>,
    };
    if (targetId) {
      await tx
        .update(groups)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(groups.id, targetId), inOrg(groups.orgId)));
      return targetId;
    }
    const [row] = await tx
      .insert(groups)
      .values({ ...values, orgId: orgId() })
      .returning({ id: groups.id });
    return row.id;
  },
  remove: () =>
    Promise.reject(new Error('Groups aren’t deleted, only changed')),
  raw: (tx, id) => rawById(tx, groups, id),
  restore: (tx, id, before) => restoreById(tx, groups, id, before),
};

const categoryAdapter: Adapter = {
  table: 'categories',
  label: 'Category',
  order: 2,
  schema: z
    .object({
      name: text(100).min(2),
      description: text(500).nullable(),
      routesTo: text(100).nullable(),
      active: z.boolean(),
      sortOrder: z.number().int(),
      custom,
    })
    .strict(),
  async snapshot(tx, id) {
    const [c] = await tx
      .select()
      .from(categories)
      .where(and(eq(categories.id, id), inOrg(categories.orgId)));
    if (!c) return null;
    return {
      name: c.name,
      key: c.name.toLowerCase(),
      data: {
        name: c.name,
        description: c.description,
        routesTo: await nameOf(tx, groups, c.defaultGroupId),
        active: c.active,
        sortOrder: c.sortOrder,
        custom: c.custom,
      },
    };
  },
  findByKey: (tx, key) => idByName(tx, 'categories', key),
  refs: (d) =>
    d.routesTo ? [{ kind: 'groups', name: d.routesTo as string }] : [],
  async write(tx, d, targetId) {
    const values = {
      name: d.name as string,
      description: d.description as string | null,
      defaultGroupId: await need(tx, 'groups', d.routesTo as string | null),
      active: d.active as boolean,
      sortOrder: d.sortOrder as number,
      custom: d.custom as Record<string, unknown>,
    };
    if (targetId) {
      await tx
        .update(categories)
        .set(values)
        .where(and(eq(categories.id, targetId), inOrg(categories.orgId)));
      return targetId;
    }
    const [row] = await tx
      .insert(categories)
      .values({ ...values, orgId: orgId() })
      .returning({ id: categories.id });
    return row.id;
  },
  remove: () =>
    Promise.reject(new Error('Categories aren’t deleted, only turned off')),
  raw: (tx, id) => rawById(tx, categories, id),
  restore: (tx, id, before) => restoreById(tx, categories, id, before),
};

const catalogAdapter: Adapter = {
  table: 'catalog_items',
  label: 'Catalog item',
  order: 3,
  schema: z
    .object({
      name: text(200).min(2),
      description: text(5000).nullable(),
      category: text(100).nullable(),
      fulfilmentGroup: text(100).nullable(),
      defaultPriority: z.enum(PRIORITIES),
      requiresApproval: z.boolean(),
      formFields: z.array(z.record(z.string(), z.unknown())).max(50),
      active: z.boolean(),
      /** Missing from sets made before customers could sign in: left as it is on the target. */
      visibility: z.enum(VISIBILITIES).optional(),
      custom,
      approvers: z.array(z.string().max(320)).max(10),
    })
    .strict(),
  async snapshot(tx, id) {
    const [c] = await tx
      .select()
      .from(catalogItems)
      .where(and(eq(catalogItems.id, id), inOrg(catalogItems.orgId)));
    if (!c) return null;
    const approvers = await tx
      .select({ email: users.email })
      .from(catalogItemApprovers)
      .innerJoin(users, eq(users.id, catalogItemApprovers.userId))
      .where(eq(catalogItemApprovers.catalogItemId, id))
      .orderBy(asc(catalogItemApprovers.step));
    return {
      name: c.name,
      key: c.name.toLowerCase(),
      data: {
        name: c.name,
        description: c.description,
        category: await nameOf(tx, categories, c.categoryId),
        fulfilmentGroup: await nameOf(tx, groups, c.fulfilmentGroupId),
        defaultPriority: c.defaultPriority,
        requiresApproval: c.requiresApproval,
        formFields: c.formFields,
        active: c.active,
        visibility: c.visibility,
        custom: c.custom,
        approvers: approvers.map((a) => a.email),
      },
    };
  },
  findByKey: (tx, key) => idByName(tx, 'catalog_items', key),
  refs: (d) => [
    ...(d.category
      ? [{ kind: 'categories' as const, name: d.category as string }]
      : []),
    ...(d.fulfilmentGroup
      ? [{ kind: 'groups' as const, name: d.fulfilmentGroup as string }]
      : []),
    ...(d.approvers as string[]).map((email) => ({
      kind: 'users' as const,
      name: email,
    })),
  ],
  async write(tx, d, targetId) {
    const values = {
      name: d.name as string,
      description: d.description as string | null,
      categoryId: await need(tx, 'categories', d.category as string | null),
      fulfilmentGroupId: await need(
        tx,
        'groups',
        d.fulfilmentGroup as string | null,
      ),
      defaultPriority: d.defaultPriority as (typeof PRIORITIES)[number],
      requiresApproval: d.requiresApproval as boolean,
      formFields: checked(
        formFieldsSchema,
        d.formFields,
        'Its form',
      ) as CatalogField[],
      active: d.active as boolean,
      visibility: d.visibility as (typeof VISIBILITIES)[number] | undefined,
      custom: d.custom as Record<string, unknown>,
    };
    let id = targetId;
    if (id)
      await tx
        .update(catalogItems)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(catalogItems.id, id), inOrg(catalogItems.orgId)));
    else
      [{ id }] = await tx
        .insert(catalogItems)
        .values({ ...values, orgId: orgId() })
        .returning({ id: catalogItems.id });
    await tx
      .delete(catalogItemApprovers)
      .where(eq(catalogItemApprovers.catalogItemId, id));
    const approvers = d.approvers as string[];
    for (const [i, email] of approvers.entries()) {
      await tx.insert(catalogItemApprovers).values({
        catalogItemId: id,
        step: i + 1,
        userId: (await need(tx, 'users', email))!,
      });
    }
    return id;
  },
  remove: () =>
    Promise.reject(new Error('Catalog items aren’t deleted, only turned off')),
  async raw(tx, id) {
    const row = await rawById(tx, catalogItems, id);
    if (!row) return null;
    const approvers = await tx
      .select()
      .from(catalogItemApprovers)
      .where(eq(catalogItemApprovers.catalogItemId, id));
    return { ...row, _approvers: approvers };
  },
  async restore(tx, id, before) {
    await tx
      .delete(catalogItemApprovers)
      .where(eq(catalogItemApprovers.catalogItemId, id));
    if (!before) return restoreById(tx, catalogItems, id, null);
    const { _approvers, ...row } = before;
    await restoreById(tx, catalogItems, id, row);
    for (const a of (_approvers as {
      catalogItemId: string;
      step: number;
      userId: string;
    }[]) ?? [])
      await tx.insert(catalogItemApprovers).values(a);
  },
};

const slaKey = (priority: string, ticketType: string | null, name: string) =>
  `${priority}|${ticketType ?? 'any'}|${name.toLowerCase()}`;

const slaAdapter: Adapter = {
  table: 'sla_policies',
  label: 'SLA definition',
  order: 4,
  schema: z
    .object({
      name: text(100),
      description: text(500),
      priority: z.enum(PRIORITIES),
      ticketType: z.enum(TICKET_TYPES).nullable(),
      responseMinutes: z.number().int().positive(),
      resolutionMinutes: z.number().int().positive(),
      calendar: text(100).nullable(),
      warnAtPercent: z.number().int().min(1).max(99),
      active: z.boolean(),
      /** The customers it's for, by name. Left out when it's for everyone. */
      companies: z.array(text(200)).min(1).max(200).optional(),
      custom,
    })
    .strict(),
  async snapshot(tx, id) {
    const [s] = await tx
      .select()
      .from(slaPolicies)
      .where(and(eq(slaPolicies.id, id), inOrg(slaPolicies.orgId)));
    if (!s) return null;
    const chosen = s.companyIds.length
      ? await tx
          .select({ name: companies.name })
          .from(companies)
          .where(
            and(inOrg(companies.orgId), inArray(companies.id, s.companyIds)),
          )
          .orderBy(asc(companies.name))
      : [];
    return {
      name: s.name || `${s.priority} ${s.ticketType ?? 'tickets'}`,
      key: slaKey(s.priority, s.ticketType, s.name),
      data: {
        name: s.name,
        description: s.description,
        priority: s.priority,
        ticketType: s.ticketType,
        responseMinutes: s.responseMinutes,
        resolutionMinutes: s.resolutionMinutes,
        calendar: await nameOf(tx, businessCalendars, s.calendarId),
        warnAtPercent: s.warnAtPercent,
        active: s.active,
        ...(chosen.length && { companies: chosen.map((c) => c.name) }),
        custom: s.custom,
      },
    };
  },
  async findByKey(tx, key) {
    const [priority, type, ...rest] = key.split('|');
    const name = rest.join('|');
    const [row] = await tx
      .select({ id: slaPolicies.id })
      .from(slaPolicies)
      .where(
        and(
          inOrg(slaPolicies.orgId),
          eq(slaPolicies.priority, priority as (typeof PRIORITIES)[number]),
          type === 'any'
            ? isNull(slaPolicies.ticketType)
            : eq(slaPolicies.ticketType, type as (typeof TICKET_TYPES)[number]),
          lower(slaPolicies.name, name),
        ),
      );
    return row?.id ?? null;
  },
  refs: (d) => [
    ...(d.calendar
      ? [{ kind: 'calendars' as const, name: d.calendar as string }]
      : []),
    ...((d.companies as string[] | undefined) ?? []).map((name) => ({
      kind: 'companies' as const,
      name,
    })),
  ],
  async write(tx, d, targetId) {
    const companyIds: string[] = [];
    for (const name of (d.companies as string[] | undefined) ?? [])
      companyIds.push((await need(tx, 'companies', name))!);
    const values = {
      name: d.name as string,
      description: d.description as string,
      priority: d.priority as (typeof PRIORITIES)[number],
      ticketType: d.ticketType as (typeof TICKET_TYPES)[number] | null,
      responseMinutes: d.responseMinutes as number,
      resolutionMinutes: d.resolutionMinutes as number,
      calendarId: await need(tx, 'calendars', d.calendar as string | null),
      warnAtPercent: d.warnAtPercent as number,
      active: d.active as boolean,
      companyIds,
      custom: d.custom as Record<string, unknown>,
    };
    if (targetId) {
      await tx
        .update(slaPolicies)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(slaPolicies.id, targetId), inOrg(slaPolicies.orgId)));
      await checkOverlap(tx, targetId);
      return targetId;
    }
    const [row] = await tx
      .insert(slaPolicies)
      .values({ ...values, orgId: orgId() })
      .returning({ id: slaPolicies.id });
    await checkOverlap(tx, row.id);
    return row.id;
  },
  remove: () =>
    Promise.reject(
      new Error('SLA definitions aren’t deleted, only turned off'),
    ),
  raw: (tx, id) => rawById(tx, slaPolicies, id),
  restore: (tx, id, before) => restoreById(tx, slaPolicies, id, before),
};

const fieldAdapter: Adapter = {
  table: 'table_fields',
  label: 'Field',
  order: 5,
  schema: z
    .object({
      table: z.enum(ACCESS_TABLES),
      key: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
      builtIn: z.boolean(),
      label: text(100),
      type: z.enum(CUSTOM_FIELD_TYPES).nullable(),
      options: z.array(text(100)).max(100),
      help: text(500),
      active: z.boolean(),
      mandatory: z.boolean(),
      hidden: z.boolean(),
      states: z.record(z.string(), z.unknown()),
      sortOrder: z.number().int(),
    })
    .strict(),
  async snapshot(tx, id) {
    const [f] = await tx
      .select()
      .from(tableFields)
      .where(and(eq(tableFields.id, id), inOrg(tableFields.orgId)));
    if (!f) return null;
    const {
      table,
      key,
      builtIn,
      label,
      type,
      options,
      help,
      active,
      mandatory,
      hidden,
      states,
      sortOrder,
    } = f;
    return {
      name: `${label || key} (${table})`,
      key: `${table}.${key}`,
      data: {
        table,
        key,
        builtIn,
        label,
        type,
        options,
        help,
        active,
        mandatory,
        hidden,
        states,
        sortOrder,
      },
    };
  },
  async findByKey(tx, k) {
    const [table, key] = k.split('.');
    const [row] = await tx
      .select({ id: tableFields.id })
      .from(tableFields)
      .where(
        and(
          inOrg(tableFields.orgId),
          eq(tableFields.table, table as (typeof ACCESS_TABLES)[number]),
          eq(tableFields.key, key),
        ),
      );
    return row?.id ?? null;
  },
  refs: () => [],
  async write(tx, d, targetId) {
    const values = {
      ...(d as unknown as typeof tableFields.$inferInsert),
      updatedAt: new Date(),
    };
    if (targetId) {
      const [here] = await tx
        .select()
        .from(tableFields)
        .where(eq(tableFields.id, targetId));
      if (here.type !== values.type)
        throw new Error(
          `It’s a ${here.type ?? 'built-in'} field here and can’t change type`,
        );
      await tx
        .update(tableFields)
        .set(values)
        .where(and(eq(tableFields.id, targetId), inOrg(tableFields.orgId)));
      return targetId;
    }
    if (values.builtIn)
      throw new Error('This FlowDesk has no built-in field by that name');
    const [row] = await tx
      .insert(tableFields)
      .values({ ...values, orgId: orgId() })
      .returning({ id: tableFields.id });
    return row.id;
  },
  remove: () =>
    Promise.reject(new Error('Fields aren’t deleted, only turned off')),
  raw: (tx, id) => rawById(tx, tableFields, id),
  restore: (tx, id, before) => restoreById(tx, tableFields, id, before),
};

const aclKey = (r: {
  table: string;
  operation: string;
  field: string | null;
  condition: string;
  roles: string[];
}) =>
  `${r.table}|${r.operation}|${r.field ?? ''}|${r.condition}|${[...r.roles].sort().join(',')}`;

async function unlocked(tx: Tx, id: string) {
  const [r] = await tx
    .select({ locked: aclRules.locked })
    .from(aclRules)
    .where(eq(aclRules.id, id));
  if (r?.locked)
    throw new Error(
      'It’s a built-in rule here, which a config set can’t change',
    );
}

const aclAdapter: Adapter = {
  table: 'acl_rules',
  label: 'Access rule',
  order: 6,
  schema: z
    .object({
      table: z.enum(ACCESS_TABLES),
      operation: z.enum(ACL_OPERATIONS),
      field: z.string().max(60).nullable(),
      roles: z.array(z.enum(INSIDE_ROLES)).max(INSIDE_ROLES.length),
      condition: z.enum(ACL_CONDITIONS),
      description: text(500),
      active: z.boolean(),
      locked: z.boolean(),
    })
    .strict(),
  async snapshot(tx, id) {
    const [r] = await tx
      .select()
      .from(aclRules)
      .where(and(eq(aclRules.id, id), inOrg(aclRules.orgId)));
    if (!r) return null;
    const data = {
      table: r.table,
      operation: r.operation,
      field: r.field,
      roles: [...r.roles].sort(),
      condition: r.condition,
      description: r.description,
      active: r.active,
      locked: r.locked,
    };
    return {
      name:
        r.description ||
        `${r.operation} ${r.table}${r.field ? `.${r.field}` : ''}`,
      key: aclKey(data),
      data,
    };
  },
  async findByKey(tx, key) {
    const rows = await tx.select().from(aclRules).where(inOrg(aclRules.orgId));
    return rows.find((r) => aclKey(r) === key)?.id ?? null;
  },
  refs: () => [],
  async write(tx, d, targetId) {
    // Built-in rules keep admins in: a set never makes, changes or removes one.
    const values = {
      ...(d as unknown as typeof aclRules.$inferInsert),
      locked: false,
      updatedAt: new Date(),
    };
    if (targetId) {
      await unlocked(tx, targetId);
      await tx
        .update(aclRules)
        .set(values)
        .where(and(eq(aclRules.id, targetId), inOrg(aclRules.orgId)));
      return targetId;
    }
    const [row] = await tx
      .insert(aclRules)
      .values({ ...values, orgId: orgId() })
      .returning({ id: aclRules.id });
    return row.id;
  },
  async remove(tx, id) {
    await unlocked(tx, id);
    await tx
      .delete(aclRules)
      .where(and(eq(aclRules.id, id), inOrg(aclRules.orgId)));
  },
  raw: (tx, id) => rawById(tx, aclRules, id),
  restore: (tx, id, before) => restoreById(tx, aclRules, id, before),
};

const layoutWhere = (list: string): SQL =>
  and(inOrg(listLayouts.orgId), eq(listLayouts.list, list))!;

const layoutAdapter: Adapter = {
  table: 'list_layouts',
  label: 'List layout',
  order: 7,
  schema: z
    .object({
      list: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
      columns: z.array(z.string().max(41)).min(1).max(30),
    })
    .strict(),
  async snapshot(tx, list) {
    const [l] = await tx.select().from(listLayouts).where(layoutWhere(list));
    return l
      ? {
          name: `${l.list} list`,
          key: l.list,
          data: { list: l.list, columns: l.columns },
        }
      : null;
  },
  async findByKey(tx, key) {
    const [l] = await tx
      .select({ list: listLayouts.list })
      .from(listLayouts)
      .where(layoutWhere(key));
    return l?.list ?? null;
  },
  refs: () => [],
  async write(tx, d) {
    const list = d.list as string;
    const columns = d.columns as string[];
    await tx
      .insert(listLayouts)
      .values({ orgId: orgId(), list, columns })
      .onConflictDoUpdate({
        target: [listLayouts.orgId, listLayouts.list],
        set: { columns, updatedAt: new Date() },
      });
    return list;
  },
  async remove(tx, list) {
    await tx.delete(listLayouts).where(layoutWhere(list));
  },
  async raw(tx, list) {
    const [l] = await tx.select().from(listLayouts).where(layoutWhere(list));
    return (l as Record<string, unknown> | undefined) ?? null;
  },
  async restore(tx, list, before) {
    await tx.delete(listLayouts).where(layoutWhere(list));
    if (before)
      await tx
        .insert(listLayouts)
        .values(revive(listLayouts, before) as typeof listLayouts.$inferInsert);
  },
};

/** Topic flows name catalog items by id: in a snapshot they carry the item's name instead. */
async function flowOut(tx: Tx, flow: TopicFlow): Promise<TopicFlow> {
  const nodes = [];
  for (const n of flow.nodes) {
    if (
      n.type === 'create_request' &&
      typeof n.data.catalogItemId === 'string'
    ) {
      const { catalogItemId, ...data } = n.data;
      nodes.push({
        ...n,
        data: {
          ...data,
          catalogItem: await nameOf(tx, catalogItems, catalogItemId),
        },
      });
    } else nodes.push(n);
  }
  return { ...flow, nodes };
}

async function flowIn(tx: Tx, flow: TopicFlow): Promise<TopicFlow> {
  const nodes = [];
  for (const n of flow.nodes) {
    if (n.type === 'create_request' && 'catalogItem' in n.data) {
      const { catalogItem, ...data } = n.data;
      nodes.push({
        ...n,
        data: {
          ...data,
          catalogItemId: await need(tx, 'catalog_items', catalogItem as string),
        },
      });
    } else nodes.push(n);
  }
  return { ...flow, nodes };
}

const topicAdapter: Adapter = {
  table: 'topics',
  label: 'Topic',
  order: 8,
  schema: z
    .object({
      name: text(100).min(1),
      description: text(500),
      keywords: z.array(text(60)).max(30),
      audience: z.enum(['desk', 'portal', 'both']),
      flow: z.object({
        nodes: z.array(z.record(z.string(), z.unknown())).max(200),
        edges: z.array(z.record(z.string(), z.unknown())).max(400),
      }),
      enabled: z.boolean(),
    })
    .strict(),
  async snapshot(tx, id) {
    const [t] = await tx
      .select()
      .from(topics)
      .where(and(eq(topics.id, id), inOrg(topics.orgId)));
    if (!t) return null;
    return {
      name: t.name,
      key: t.name.toLowerCase(),
      data: {
        name: t.name,
        description: t.description,
        keywords: t.keywords,
        audience: t.audience,
        flow: await flowOut(tx, t.flow),
        enabled: t.enabled,
      },
    };
  },
  async findByKey(tx, key) {
    const [row] = await tx
      .select({ id: topics.id })
      .from(topics)
      .where(and(inOrg(topics.orgId), lower(topics.name, key)));
    return row?.id ?? null;
  },
  refs: (d) =>
    ((d.flow as TopicFlow).nodes ?? [])
      .filter(
        (n) =>
          n.type === 'create_request' &&
          typeof n.data?.catalogItem === 'string',
      )
      .map((n) => ({
        kind: 'catalog_items' as const,
        name: n.data.catalogItem as string,
      })),
  async write(tx, d, targetId) {
    const values = {
      name: d.name as string,
      description: d.description as string,
      keywords: d.keywords as string[],
      audience: d.audience as 'desk' | 'portal' | 'both',
      flow: checked(
        flowSchema,
        await flowIn(tx, d.flow as TopicFlow),
        'Its flow',
      ) as TopicFlow,
      enabled: d.enabled as boolean,
    };
    if (targetId) {
      await tx
        .update(topics)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(topics.id, targetId), inOrg(topics.orgId)));
      return targetId;
    }
    const [row] = await tx
      .insert(topics)
      .values({ ...values, orgId: orgId() })
      .returning({ id: topics.id });
    return row.id;
  },
  async remove(tx, id) {
    await tx.delete(topics).where(and(eq(topics.id, id), inOrg(topics.orgId)));
  },
  raw: (tx, id) => rawById(tx, topics, id),
  restore: (tx, id, before) => restoreById(tx, topics, id, before),
};

/** Where a section goes in the menu isn't carried: a new one goes last, one that's here stays put. */
const menuAdapter: Adapter = {
  table: 'menu_sections',
  label: 'Menu section',
  order: 9,
  schema: menuSectionSchema,
  async snapshot(tx, id) {
    const [s] = await tx
      .select()
      .from(menuSections)
      .where(and(eq(menuSections.id, id), inOrg(menuSections.orgId)));
    return s
      ? {
          name: s.name,
          key: s.name.toLowerCase(),
          data: { name: s.name, roles: s.roles, topics: s.topics },
        }
      : null;
  },
  async findByKey(tx, key) {
    const [row] = await tx
      .select({ id: menuSections.id })
      .from(menuSections)
      .where(and(inOrg(menuSections.orgId), lower(menuSections.name, key)));
    return row?.id ?? null;
  },
  refs: () => [],
  async write(tx, d, targetId) {
    const values = checked(menuSectionSchema, d, 'This section');
    if (targetId) {
      await tx
        .update(menuSections)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(menuSections.id, targetId), inOrg(menuSections.orgId)));
      return targetId;
    }
    const [{ last }] = await tx
      .select({
        last: sql<number>`coalesce(max(${menuSections.position}), 0)::int`,
      })
      .from(menuSections)
      .where(inOrg(menuSections.orgId));
    const [row] = await tx
      .insert(menuSections)
      .values({ ...values, orgId: orgId(), position: last + 1 })
      .returning({ id: menuSections.id });
    return row.id;
  },
  async remove(tx, id) {
    await tx
      .delete(menuSections)
      .where(and(eq(menuSections.id, id), inOrg(menuSections.orgId)));
  },
  raw: (tx, id) => rawById(tx, menuSections, id),
  restore: (tx, id, before) => restoreById(tx, menuSections, id, before),
};

type NamedActions = { group: string | null; assignee: string | null; subtask: { title: string; group: string } | null; request?: NamedRequest | null };
/** `name` is the REST request's name and the method's: “Asset register, Add a laptop”. */
type NamedRequest = { name: string; values: Record<string, string>; note: boolean };
const NOTHING = { priority: null, status: null, statusNote: '', fields: [], note: '' };

/**
 * Who's told, and who gets the record, are carried by email address and group name. The rule starts
 * afresh where it arrives; one that changes records waits for an admin there to save it in their name.
 */
const ruleAdapter: Adapter = {
  table: 'notification_rules',
  label: 'Automation rule',
  order: 10,
  schema: z
    .object({
      ...ruleFields,
      recipients: z
        .object({
          people: z.array(text(40)).max(10),
          users: z.array(text(320)).max(50),
          groups: z.array(text(100)).max(20),
          roles: ruleFields.recipients.shape.roles,
        })
        .strict(),
      // Left out by a FlowDesk whose rules only told people.
      actions: z
        .object({
          ...actionFields,
          group: text(100).nullable().default(null),
          assignee: text(320).nullable().default(null),
          subtask: z.object({ title: text(200), group: text(100) }).strict().nullable().default(null),
          // The REST request itself holds a key, so it stays behind: one of the same name must be there.
          request: z.object({ ...requestFields, name: text(200) }).strict().nullable().optional(),
        })
        .strict()
        .default({ ...NOTHING, group: null, assignee: null, subtask: null }),
    })
    .strict()
    .superRefine(({ recipients: { people, users, groups, roles }, actions: { group, assignee, subtask, request, ...a }, ...r }, ctx) => {
      const problem = ruleProblem({
        ...r,
        recipients: { people, roles, userIds: users, groupIds: groups },
        actions: { ...a, groupId: group, assigneeId: assignee, subtask: subtask && { title: subtask.title, groupId: subtask.group }, request: request && { methodId: request.name, values: request.values, note: request.note } },
      });
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    }),
  async snapshot(tx, id) {
    const [r] = await tx
      .select()
      .from(notificationRules)
      .where(and(eq(notificationRules.id, id), inOrg(notificationRules.orgId)));
    if (!r) return null;
    const { people, roles, userIds, groupIds } = r.recipients;
    const groupName = async (id: string | null) => (id ? ((await tx.select({ name: groups.name }).from(groups).where(and(inOrg(groups.orgId), eq(groups.id, id))))[0]?.name ?? null) : null);
    const named = userIds.length
      ? await tx
          .select({ name: users.email })
          .from(users)
          .where(and(inOrg(users.orgId), inArray(users.id, userIds)))
          .orderBy(asc(users.email))
      : [];
    const chosen = groupIds.length
      ? await tx
          .select({ name: groups.name })
          .from(groups)
          .where(and(inOrg(groups.orgId), inArray(groups.id, groupIds)))
          .orderBy(asc(groups.name))
      : [];
    return {
      name: r.name,
      key: r.name.toLowerCase(),
      data: {
        name: r.name,
        table: r.table,
        conditions: r.conditions,
        recipients: {
          people,
          users: named.map((u) => u.name),
          groups: chosen.map((g) => g.name),
          roles,
        },
        subject: r.subject,
        message: r.message,
        byEmail: r.byEmail,
        inApp: r.inApp,
        repeatHours: r.repeatHours,
        tellExisting: r.tellExisting,
        actions: {
          priority: r.actions.priority,
          status: r.actions.status,
          statusNote: r.actions.statusNote,
          fields: r.actions.fields,
          note: r.actions.note,
          group: await groupName(r.actions.groupId),
          assignee: await emailOf(tx, r.actions.assigneeId),
          subtask: r.actions.subtask && { title: r.actions.subtask.title, group: (await groupName(r.actions.subtask.groupId)) ?? '' },
          ...(r.actions.request && { request: await requestName(tx, r.actions.request) }),
        },
        active: r.active,
      },
    };
  },
  async findByKey(tx, key) {
    const [row] = await tx
      .select({ id: notificationRules.id })
      .from(notificationRules)
      .where(
        and(inOrg(notificationRules.orgId), lower(notificationRules.name, key)),
      );
    return row?.id ?? null;
  },
  refs: (d) => {
    const { users: people, groups: chosen } = d.recipients as {
      users: string[];
      groups: string[];
    };
    const { group, assignee, subtask, request } = (d.actions ?? { ...NOTHING, group: null, assignee: null, subtask: null }) as NamedActions;
    return [
      ...people.map((name) => ({ kind: 'users' as const, name })),
      ...chosen.map((name) => ({ kind: 'groups' as const, name })),
      ...(assignee ? [{ kind: 'users' as const, name: assignee }] : []),
      ...(request ? [{ kind: 'rest_methods' as const, name: request.name }] : []),
      ...[group, subtask?.group].filter((name): name is string => !!name).map((name) => ({ kind: 'groups' as const, name })),
    ];
  },
  async write(tx, d, targetId) {
    const { group, assignee, subtask, request, ...rest } = (d.actions ?? { ...NOTHING, group: null, assignee: null, subtask: null }) as NamedActions;
    const actions = {
      ...rest,
      groupId: await need(tx, 'groups', group),
      assigneeId: await need(tx, 'users', assignee),
      subtask: subtask && { title: subtask.title, groupId: await need(tx, 'groups', subtask.group) },
      ...(request && { request: { methodId: await need(tx, 'rest_methods', request.name), values: request.values, note: request.note } }),
    };
    const { people, roles, ...named } = d.recipients as {
      people: string[];
      roles: RuleRecipients['roles'];
      users: string[];
      groups: string[];
    };
    const userIds: string[] = [];
    for (const email of named.users)
      userIds.push((await need(tx, 'users', email))!);
    const groupIds: string[] = [];
    for (const name of named.groups)
      groupIds.push((await need(tx, 'groups', name))!);
    const values = checked(
      ruleSchema,
      { ...d, recipients: { people, roles, userIds, groupIds }, actions },
      'This rule',
    );
    if (targetId) {
      await tx
        .delete(notificationMatches)
        .where(eq(notificationMatches.ruleId, targetId));
      await tx
        .update(notificationRules)
        .set({ ...values, startedAt: null, runAsId: null, updatedAt: new Date() })
        .where(
          and(
            eq(notificationRules.id, targetId),
            inOrg(notificationRules.orgId),
          ),
        );
      return targetId;
    }
    const [row] = await tx
      .insert(notificationRules)
      .values({ ...values, orgId: orgId() })
      .returning({ id: notificationRules.id });
    return row.id;
  },
  async remove(tx, id) {
    await tx
      .delete(notificationRules)
      .where(
        and(eq(notificationRules.id, id), inOrg(notificationRules.orgId)),
      );
  },
  raw: (tx, id) => rawById(tx, notificationRules, id),
  async restore(tx, id, before) {
    await tx
      .delete(notificationMatches)
      .where(eq(notificationMatches.ruleId, id));
    await restoreById(
      tx,
      notificationRules,
      id,
      before && { ...before, startedAt: null },
    );
  },
};

export const ADAPTERS: Record<ConfigTable, Adapter> = {
  groups: groupAdapter,
  categories: categoryAdapter,
  catalog_items: catalogAdapter,
  sla_policies: slaAdapter,
  table_fields: fieldAdapter,
  acl_rules: aclAdapter,
  list_layouts: layoutAdapter,
  topics: topicAdapter,
  menu_sections: menuAdapter,
  notification_rules: ruleAdapter,
};

/** Which config table each kind of reference lives in, when a set can bring it along. */
export const REF_TABLE: Partial<Record<Ref['kind'], ConfigTable>> = {
  groups: 'groups',
  categories: 'categories',
  catalog_items: 'catalog_items',
};
