import { BadRequestException, ConflictException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../database/db.js';
import { auditLog, tableFields } from '../database/schema.js';
import { orgId } from '../tenancy/tenant.js';
import { LIST_FIELDS } from './list-fields.js';
import { CUSTOM_TABLES, keyFor, mergeCustom, missingFields, TABLES, type CustomTable, type TableField } from './field-catalog.js';
import type { FilterFields } from '../conditions/conditions.js';
import type { FieldDto, NewFieldDto } from './fields.schemas.js';
import { ConfigRecorder } from '../config-sets/recorder.service.js';

type Row = typeof tableFields.$inferSelect;
const LIST_FIELDS_OF: Partial<Record<CustomTable, FilterFields>> = LIST_FIELDS;
const ENTITY = '00000000-0000-0000-0000-000000000000';

/**
 * Admins' fields and field rules, every workspace's kept in memory and reloaded after each change (one API
 * instance, like the access rules). Every table's service asks it to check a record's
 * values before saving: which added columns it may hold, and which fields must be filled.
 */
@Injectable()
export class FieldsService implements OnModuleInit {
  private rows: Row[] = [];

  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly recorder: ConfigRecorder,
  ) {}

  async onModuleInit() {
    await this.reload();
  }

  /** This workspace's rows. */
  private ours() {
    const org = orgId();
    return this.rows.filter((r) => r.orgId === org);
  }

  async reload() {
    this.rows = await this.db.select().from(tableFields).orderBy(tableFields.sortOrder, tableFields.createdAt);
  }

  /** A table's fields: its number and Sys ID, the built-in ones in their own order, the ones FlowDesk keeps, then added columns. */
  fields(table: CustomTable): TableField[] {
    const rows = this.ours().filter((r) => r.table === table);
    const builtIn = TABLES[table].fields.map((f): TableField => {
      const row = rows.find((r) => r.builtIn && r.key === f.key);
      return {
        key: f.key,
        label: f.label,
        builtIn: true,
        core: !!f.core,
        prop: f.prop,
        kind: f.kind,
        ref: f.ref,
        fixed: false,
        listed: !!f.listed,
        onCreate: f.onCreate,
        onUpdate: f.onUpdate,
        options: [],
        help: '',
        active: f.core ? true : (row?.active ?? true),
        mandatory: f.core ? true : (row?.mandatory ?? false),
        hidden: f.core ? false : (row?.hidden ?? false),
        states: f.core ? {} : (row?.states ?? {}),
      };
    });
    const added = rows
      .filter((r) => !r.builtIn)
      .map(
        (r): TableField => ({
          key: r.key,
          label: r.label,
          builtIn: false,
          core: false,
          type: r.type ?? 'text',
          kind: r.type ?? 'text',
          fixed: false,
          listed: false,
          options: r.options,
          help: r.help,
          onCreate: true,
          onUpdate: true,
          active: r.active,
          mandatory: r.mandatory,
          hidden: r.hidden,
          states: r.states,
        }),
      );
    const fixed = TABLES[table].fixed.map((f): TableField => ({
      ...f,
      builtIn: true,
      core: false,
      fixed: true,
      listed: !!f.listed || !!(f.key === 'sys_id' && LIST_FIELDS_OF[table]?.sys_id),
      choices: LIST_FIELDS_OF[table]?.[f.key]?.choices,
      onCreate: false,
      onUpdate: false,
      options: [],
      help: '',
      active: true,
      mandatory: false,
      hidden: false,
      states: {},
    }));
    const naming = (f: TableField) => f.key === 'number' || f.key === 'sys_id';
    return [...fixed.filter(naming), ...builtIn, ...fixed.filter((f) => !naming(f)), ...added];
  }

  /** Every table's fields, for the web app's forms and lists. */
  all() {
    return Object.fromEntries(CUSTOM_TABLES.map((t) => [t, { label: TABLES[t].label, states: TABLES[t].states, fields: this.fields(t) }]));
  }

  /**
   * Checks a record about to be saved, and returns its new `custom`. `values` holds the
   * built-in fields by key as they will be after the save; `state` is the state it will be in.
   * Throws 400 naming what's wrong or missing.
   */
  prepare(
    table: CustomTable,
    {
      values,
      custom,
      before = {},
      state = null,
      scope,
    }: { values: Record<string, unknown>; custom?: Record<string, unknown>; before?: Record<string, unknown>; state?: string | null; scope: 'create' | 'update' },
  ) {
    const fields = this.fields(table);
    const merged = mergeCustom(fields, before, custom);
    if (!merged.ok) throw new BadRequestException(merged.error);
    const missing = missingFields(fields, values, merged.custom, state, scope);
    if (missing.length) throw new BadRequestException(`Required${state ? ` when ${stateLabel(state)}` : ''}: ${missing.join(', ')}`);
    return merged.custom;
  }

  /** Refuses values the added columns can't take, or columns that aren't there. */
  check(table: CustomTable, custom: Record<string, unknown>) {
    const merged = mergeCustom(this.fields(table), {}, custom);
    if (!merged.ok) throw new BadRequestException(merged.error);
  }

  /** A record's built-in field values, by the names field rules use. */
  valuesOf(table: CustomTable, record: Record<string, unknown>) {
    return Object.fromEntries(TABLES[table].fields.map((f) => [f.key, record[f.prop]]));
  }

  /** The labels of added columns whose values changed, for the record's history. */
  describeChanges(table: CustomTable, before: Record<string, unknown>, after: Record<string, unknown>) {
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const f of this.fields(table).filter((x) => !x.builtIn)) {
      if (JSON.stringify(before[f.key] ?? null) !== JSON.stringify(after[f.key] ?? null)) {
        changes[f.label] = { from: before[f.key] ?? null, to: after[f.key] ?? null };
      }
    }
    return changes;
  }

  // ---------------------------------------------------------------- managing fields

  get(table: CustomTable, key: string) {
    const field = this.fields(table).find((f) => f.key === key);
    if (!field) throw new NotFoundException(`No field "${key}" on ${TABLES[table].label}`);
    return field;
  }

  /** Adds a column to a table. Its key comes from the label and never changes. */
  async create(actorId: string, table: CustomTable, input: NewFieldDto) {
    const taken = new Set(this.fields(table).map((f) => f.key));
    const base = keyFor(input.label);
    let key = base;
    for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
    const states = this.checkStates(table, input.states);
    const sortOrder = this.ours().filter((r) => r.table === table && !r.builtIn).length + 1;
    await this.db.transaction(async (tx) => {
      const [row] = await tx.insert(tableFields).values({
        orgId: orgId(),
        table,
        key,
        builtIn: false,
        label: input.label,
        type: input.type,
        options: input.type === 'choice' ? (input.options ?? []) : [],
        help: input.help ?? '',
        active: input.active ?? true,
        mandatory: input.mandatory ?? false,
        hidden: input.hidden ?? false,
        states,
        sortOrder,
        updatedById: actorId,
      }).returning({ id: tableFields.id });
      await this.recorder.record(actorId, 'table_fields', row.id, tx);
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'table_field', entityId: ENTITY, actorId, action: 'created', changes: { [`${table}.${key}`]: { from: null, to: input.label } } });
    });
    await this.reload();
    return this.get(table, key);
  }

  /** Changes a field's settings; added columns can also change their label, options and help. */
  async update(actorId: string, table: CustomTable, key: string, input: FieldDto) {
    const before = this.get(table, key);
    if (before.fixed) throw new ConflictException(`${before.label} is kept by FlowDesk: it has no settings.`);
    if (before.core) throw new ConflictException(`${before.label} is always shown and always filled: the record can’t exist without it.`);
    if (before.builtIn && (input.label !== undefined || input.options !== undefined || input.help !== undefined)) {
      throw new BadRequestException('Built-in fields keep their label');
    }
    if (input.options !== undefined && before.type !== 'choice') throw new BadRequestException('Only choice fields have options');
    if (input.options !== undefined && input.options.length < 2) throw new BadRequestException('A choice needs at least two options');
    const states = input.states === undefined ? before.states : this.checkStates(table, input.states);
    const set = {
      active: input.active ?? before.active,
      mandatory: input.mandatory ?? before.mandatory,
      hidden: input.hidden ?? before.hidden,
      states,
      ...(!before.builtIn && { label: input.label ?? before.label, options: input.options ?? before.options, help: input.help ?? before.help }),
      updatedById: actorId,
      updatedAt: new Date(),
    };
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of ['active', 'mandatory', 'hidden', 'states', 'label', 'options', 'help'] as const) {
      if (k in set && JSON.stringify(before[k]) !== JSON.stringify(set[k as keyof typeof set])) changes[k] = { from: before[k], to: set[k as keyof typeof set] };
    }
    if (!Object.keys(changes).length) return before;
    await this.db.transaction(async (tx) => {
      const existing = this.ours().find((r) => r.table === table && r.key === key);
      const [row] = existing
        ? await tx.update(tableFields).set(set).where(and(eq(tableFields.orgId, orgId()), eq(tableFields.table, table), eq(tableFields.key, key))).returning({ id: tableFields.id })
        : await tx.insert(tableFields).values({ orgId: orgId(), table, key, builtIn: true, ...set }).returning({ id: tableFields.id });
      await this.recorder.record(actorId, 'table_fields', row.id, tx);
      await tx.insert(auditLog).values({ orgId: orgId(), entityType: 'table_field', entityId: ENTITY, actorId, action: 'updated', changes: { field: { from: null, to: `${table}.${key}` }, ...changes } });
    });
    await this.reload();
    return this.get(table, key);
  }

  /** Only the table's own states, and only rules that say something. */
  private checkStates(table: CustomTable, states: Record<string, { mandatory?: boolean; hidden?: boolean }> | undefined) {
    const out: Record<string, { mandatory?: boolean; hidden?: boolean }> = {};
    for (const [state, rule] of Object.entries(states ?? {})) {
      if (!TABLES[table].states.includes(state)) throw new BadRequestException(`${TABLES[table].label} have no state "${state}"`);
      const clean = { ...(rule.mandatory !== undefined && { mandatory: rule.mandatory }), ...(rule.hidden !== undefined && { hidden: rule.hidden }) };
      if (Object.keys(clean).length) out[state] = clean;
    }
    return out;
  }
}

const stateLabel = (state: string) => state.replace(/_/g, ' ');
