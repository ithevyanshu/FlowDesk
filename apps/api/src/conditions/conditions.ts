// Condition filters for lists, written as ServiceNow writes them: an encoded query.
//
//   priority=P1^ORpriority=P2^statusINnew,assigned^titleLIKEprinter
//
// Conditions are joined by ^ (and) or ^OR (or); an OR joins the condition before it, so the
// example reads (priority is P1 or P2) and status is New or Assigned and the title has "printer".
// Each condition is a field, an operator and a value. Fields come from the list (FilterFields),
// operators from a fixed set, and values are always passed to SQL as parameters.
import { BadRequestException } from '@nestjs/common';
import { and, ilike, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { TableField } from '../fields/field-catalog.js';

/** What a field holds, which decides the operators it offers. */
export type FilterKind = 'text' | 'choice' | 'number' | 'date' | 'day' | 'boolean';

export interface FilterField {
  /** The value compared: a column, or SQL that gives one (a name looked up by id). */
  expr: AnyColumn | SQL;
  kind: FilterKind;
  /** Choice fields: the values allowed. */
  choices?: readonly string[];
}
export type FilterFields = Record<string, FilterField>;

/** Every operator, longest first so a term is read with the right one (<= before <). */
export const FILTER_OPERATORS = [
  'ISNOTEMPTY',
  'STARTSWITH',
  'OLDERHOURS',
  'OLDERDAYS',
  'ENDSWITH',
  'LASTDAYS',
  'NEXTDAYS',
  'ISEMPTY',
  'NOTLIKE',
  'BEFORE',
  'NOTIN',
  'AFTER',
  'LIKE',
  'IN',
  'ON',
  '!=',
  '<=',
  '>=',
  '=',
  '<',
  '>',
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

/** The operators each kind of field offers. */
export const OPERATORS_FOR: Record<FilterKind, readonly FilterOperator[]> = {
  text: ['=', '!=', 'LIKE', 'NOTLIKE', 'STARTSWITH', 'ENDSWITH', 'ISEMPTY', 'ISNOTEMPTY'],
  choice: ['=', '!=', 'IN', 'NOTIN', 'ISEMPTY', 'ISNOTEMPTY'],
  number: ['=', '!=', '<', '<=', '>', '>=', 'ISEMPTY', 'ISNOTEMPTY'],
  date: ['ON', 'BEFORE', 'AFTER', 'LASTDAYS', 'NEXTDAYS', 'OLDERDAYS', 'OLDERHOURS', 'ISEMPTY', 'ISNOTEMPTY'],
  day: ['ON', 'BEFORE', 'AFTER', 'LASTDAYS', 'NEXTDAYS', 'OLDERDAYS', 'ISEMPTY', 'ISNOTEMPTY'],
  boolean: ['='],
};

export interface Condition {
  field: string;
  op: FilterOperator;
  value: string;
  /** Joined to the condition before it by OR rather than AND. */
  or: boolean;
}

/** Date operators whose value is a length of time from now, not a date. */
const RELATIVE: readonly FilterOperator[] = ['LASTDAYS', 'NEXTDAYS', 'OLDERDAYS', 'OLDERHOURS'];

/** The most conditions one filter may hold. */
export const MAX_CONDITIONS = 30;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const bad = (message: string) => new BadRequestException(`Filter: ${message}`);

/** Reads an encoded query against a list's fields. Throws 400 naming the first thing wrong. */
export function parseConditions(encoded: string, fields: FilterFields): Condition[] {
  const terms = encoded.split('^').filter((t) => t !== '');
  if (terms.length > MAX_CONDITIONS) throw bad(`at most ${MAX_CONDITIONS} conditions`);
  // The longest key first, so a key that begins another (status, statusNote) can't take its place.
  const keys = Object.keys(fields).sort((a, b) => b.length - a.length);
  return terms.map((raw, i) => {
    const isOr = i > 0 && raw.startsWith('OR');
    const term = isOr ? raw.slice(2) : raw;
    let op: FilterOperator | undefined;
    const key = keys.find((k) => term.startsWith(k) && (op = FILTER_OPERATORS.find((o) => term.startsWith(o, k.length))));
    if (!key || !op) throw bad(`can't read "${term.slice(0, 60)}"`);
    const field = fields[key];
    if (!OPERATORS_FOR[field.kind].includes(op)) throw bad(`${key} can't use ${op}`);
    const value = term.slice(key.length + op.length);
    checkValue(key, field, op, value);
    return { field: key, op, value, or: isOr };
  });
}

function checkValue(key: string, field: FilterField, op: FilterOperator, value: string) {
  if (op === 'ISEMPTY' || op === 'ISNOTEMPTY') {
    if (value) throw bad(`${key} ${op} takes no value`);
    return;
  }
  if (value.length > 200) throw bad(`${key}: the value is too long`);
  switch (field.kind) {
    case 'text':
      if (!value) throw bad(`${key}: give a value`);
      return;
    case 'choice': {
      const values = op === 'IN' || op === 'NOTIN' ? value.split(',') : [value];
      const unknown = values.find((v) => !field.choices?.includes(v));
      if (unknown !== undefined) throw bad(`${key} has no value "${unknown}"`);
      return;
    }
    case 'number':
      if (value.trim() === '' || !Number.isFinite(Number(value))) throw bad(`${key}: "${value}" isn't a number`);
      return;
    case 'date':
    case 'day':
      if (RELATIVE.includes(op)) {
        if (!/^\d{1,4}$/.test(value) || Number(value) < 1) throw bad(`${key}: give a number of ${op === 'OLDERHOURS' ? 'hours' : 'days'}`);
      } else if (!DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
        throw bad(`${key}: "${value}" isn't a date (YYYY-MM-DD)`);
      }
      return;
    case 'boolean':
      if (value !== 'true' && value !== 'false') throw bad(`${key}: true or false`);
  }
}

/** Escapes LIKE wildcards so a search for "100%" matches literally. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** One condition as SQL. */
function conditionSql({ field: key, op, value }: Condition, fields: FilterFields, timeZone: string): SQL {
  const { expr: e, kind } = fields[key];
  if (op === 'ISEMPTY') return kind === 'text' ? sql`(${e} is null or ${e} = '')` : sql`${e} is null`;
  if (op === 'ISNOTEMPTY') return kind === 'text' ? sql`(${e} is not null and ${e} <> '')` : sql`${e} is not null`;
  switch (kind) {
    case 'text':
      if (op === '=') return sql`lower(${e}) = lower(${value})`;
      if (op === '!=') return sql`(${e} is null or lower(${e}) <> lower(${value}))`;
      if (op === 'LIKE') return ilike(e, `%${escapeLike(value)}%`);
      if (op === 'NOTLIKE') return sql`(${e} is null or ${e} not ilike ${`%${escapeLike(value)}%`})`;
      if (op === 'STARTSWITH') return ilike(e, `${escapeLike(value)}%`);
      return ilike(e, `%${escapeLike(value)}`);
    case 'choice': {
      const list = (op === 'IN' || op === 'NOTIN' ? value.split(',') : [value]).map((v) => sql`${v}`);
      const within = sql`${e} in (${sql.join(list, sql`, `)})`;
      return op === '=' || op === 'IN' ? within : sql`(${e} is null or not ${within})`;
    }
    case 'number': {
      const n = Number(value);
      if (op === '!=') return sql`(${e} is null or ${e} <> ${n})`;
      return sql`${e} ${sql.raw(op)} ${n}`;
    }
    case 'date':
    case 'day': {
      if (op === 'LASTDAYS') return sql`${e} >= now() - make_interval(days => ${Number(value)})`;
      if (op === 'OLDERHOURS') return sql`${e} < now() - make_interval(hours => ${Number(value)})`;
      const today = sql`(now() at time zone ${timeZone})::date`;
      if (op === 'OLDERDAYS') return kind === 'date' ? sql`${e} < now() - make_interval(days => ${Number(value)})` : sql`${e} < ${today} - ${Number(value)}::int`;
      if (op === 'NEXTDAYS') return kind === 'date' ? sql`${e} between now() and now() + make_interval(days => ${Number(value)})` : sql`${e} between ${today} and ${today} + ${Number(value)}::int`;
      // An instant counts on the day it falls on in the workspace's time zone.
      const day = kind === 'date' ? sql`(${e} at time zone ${timeZone})::date` : e;
      const compare = op === 'ON' ? '=' : op === 'BEFORE' ? '<' : '>';
      return sql`${day} ${sql.raw(compare)} ${value}::date`;
    }
    case 'boolean':
      return sql`coalesce(${e}, false) = ${value === 'true'}`;
  }
}

/** The filter as one SQL condition, or undefined when it has none. */
export function conditionsSql(conditions: Condition[], fields: FilterFields, timeZone = process.env.REPORT_TIME_ZONE ?? 'Asia/Kolkata'): SQL | undefined {
  if (!conditions.length) return undefined;
  const groups: SQL[][] = [];
  for (const c of conditions) {
    const one = conditionSql(c, fields, timeZone);
    if (c.or && groups.length) groups[groups.length - 1].push(one);
    else groups.push([one]);
  }
  return and(...groups.map((g) => (g.length === 1 ? g[0] : or(...g)!)));
}

/** Reads and builds a list's filter in one step: undefined when there is none. */
export const filterSql = (encoded: string | undefined, fields: FilterFields) =>
  encoded ? conditionsSql(parseConditions(encoded, fields), fields) : undefined;

/** The columns admins added to a table, as filter fields on its `custom` values. */
export function customFilterFields(tableFields: TableField[], custom: AnyColumn): FilterFields {
  const out: FilterFields = {};
  for (const f of tableFields) {
    if (f.builtIn || !f.active) continue;
    const text = sql`(${custom} ->> ${f.key})`;
    if (f.type === 'number') out[f.key] = { kind: 'number', expr: sql`(case when jsonb_typeof(${custom} -> ${f.key}) = 'number' then (${custom} ->> ${f.key})::numeric end)` };
    else if (f.type === 'date') out[f.key] = { kind: 'day', expr: sql`(case when ${text} ~ '^\\d{4}-\\d{2}-\\d{2}$' then ${text}::date end)` };
    else if (f.type === 'checkbox') out[f.key] = { kind: 'boolean', expr: sql`(${custom} -> ${f.key}) = 'true'::jsonb` };
    else if (f.type === 'choice') out[f.key] = { kind: 'choice', expr: text, choices: f.options };
    else out[f.key] = { kind: 'text', expr: text };
  }
  return out;
}
