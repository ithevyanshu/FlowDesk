import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, inArray } from 'drizzle-orm';
import { dayIn, TIME_ZONE } from '../crm/days.js';
import { ExportService, type ExportFilters } from '../data-transfer/export.service.js';
import { cellText, toCsv, type Cell, type ExportRow } from '../data-transfer/formats.js';
import type { Db } from '../database/db.js';
import { users, type ReportDefinition, type RuleTable } from '../database/schema.js';
import { FieldsService } from '../fields/fields.service.js';
import { inOrg } from '../tenancy/tenant.js';
import type { User } from '../users/user.js';

export interface ReportColumn {
  key: string;
  label: string;
  kind: 'text' | 'number' | 'date' | 'day';
}
export type ReportCell = string | number | null;
export type ReportResult =
  | { kind: 'list'; columns: ReportColumn[]; rows: { ref: string; cells: ReportCell[] }[]; total: number }
  | { kind: 'summary'; by: string; measure: string; rows: { label: string; value: number; count: number }[]; total: number; value: number };

/** Columns that hold someone's address: a report names the person. */
const PEOPLE = new Set(['requester', 'opened_by', 'assigned_to', 'created_by', 'owner']);
/** Kept as the database has them, in_progress: a report says In progress. */
const WORDS = new Set(['status', 'type', 'outcome', 'risk', 'impact']);
const DAYS = new Set(['expected_close']);
const LONG_TEXT = 300;
const HOUR = 3_600_000;
/** Worked out from two of a record's own dates. */
const HOURS: Partial<Record<RuleTable, { key: string; label: string; to: string }[]>> = {
  incidents: [
    { key: 'hours_to_respond', label: 'Hours to first response', to: 'first_responded_at' },
    { key: 'hours_to_resolve', label: 'Hours to resolve', to: 'resolved_at' },
  ],
  requests: [
    { key: 'hours_to_respond', label: 'Hours to first response', to: 'first_responded_at' },
    { key: 'hours_to_resolve', label: 'Hours to resolve', to: 'resolved_at' },
  ],
  problems: [{ key: 'hours_to_resolve', label: 'Hours to resolve', to: 'resolved_at' }],
  subtasks: [{ key: 'hours_to_close', label: 'Hours to close', to: 'closed_at' }],
};
const REF: Partial<Record<RuleTable, string>> = { assets: 'tag', contacts: 'sys_id' };

const sentence = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).replaceAll('_', ' ');
const round = (n: number) => Math.round(n * 100) / 100;
const monthName = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'short', year: 'numeric' });
const dayName = new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', dateStyle: 'medium' });
const time = new Intl.DateTimeFormat('en-IN', { timeZone: TIME_ZONE, dateStyle: 'medium', timeStyle: 'short' });

/**
 * Works out what a report shows one person, from the rows an export of theirs would hold: the
 * lists' filters, access rules and hidden columns apply as they do there.
 */
@Injectable()
export class ReportRunner {
  constructor(
    @InjectDrizzle() private readonly db: Db,
    private readonly exports: ExportService,
    private readonly fields: FieldsService,
  ) {}

  /** The columns this person can use for a table. */
  async columns(user: User, table: RuleTable) {
    // No record has this id, so only the columns come back.
    return (await this.load(user, table, 'sys_id=none')).columns;
  }

  async run(user: User, d: ReportDefinition, most = 500): Promise<ReportResult> {
    const { columns, rows } = await this.load(user, d.table, d.conditions);
    return d.kind === 'list' ? this.list(d, columns, rows, most) : this.summary(d, columns, rows);
  }

  async csv(user: User, d: ReportDefinition) {
    const result = await this.run(user, d, Infinity);
    if (result.kind === 'summary') {
      const columns = [
        { key: 'label', label: result.by },
        { key: 'count', label: 'Records' },
        { key: 'value', label: result.measure },
      ];
      return toCsv(d.measure === 'count' ? columns.slice(0, 2) : columns, result.rows);
    }
    return toCsv(
      result.columns,
      result.rows.map((r) => Object.fromEntries(result.columns.map((c, i) => [c.key, r.cells[i]]))),
    );
  }

  /** The words a cell is read as in an email. */
  said(cell: ReportCell, kind: ReportColumn['kind']): string | number {
    if (cell === null) return '';
    if (kind === 'date') return time.format(new Date(cell));
    if (kind === 'day') return dayName.format(new Date(cell));
    return typeof cell === 'string' && cell.length > 80 ? `${cell.slice(0, 79)}…` : cell;
  }

  private async load(user: User, table: RuleTable, conditions: string) {
    const { columns, rows } = await this.exports.rows(user, table, { filter: conditions || undefined } as ExportFilters);
    const added = new Map(this.fields.fields(table).filter((f) => !f.builtIn).flatMap((f) => [[f.key, f.type], [`custom_${f.key}`, f.type]] as const));
    const kindOf = (key: string): ReportColumn['kind'] => {
      const type = added.get(key);
      if (type) return type === 'number' ? 'number' : type === 'date' ? 'day' : 'text';
      return key === 'value' ? 'number' : DAYS.has(key) ? 'day' : /_at$|^planned_(start|end)$/.test(key) ? 'date' : 'text';
    };
    const hours = (HOURS[table] ?? []).filter((h) => columns.some((c) => c.key === h.to));
    const names = await this.names(rows);
    return {
      columns: [...columns.map((c) => ({ ...c, kind: kindOf(c.key) })), ...hours.map(({ key, label }) => ({ key, label, kind: 'number' as const }))],
      rows: rows.map((row) => {
        const out: ExportRow = { ...row };
        for (const key of PEOPLE) if (typeof out[key] === 'string') out[key] = names.get(out[key]) ?? out[key];
        for (const key of WORDS) if (typeof out[key] === 'string') out[key] = sentence(out[key]);
        for (const h of hours) {
          const [from, to] = [row.created_at, row[h.to]];
          out[h.key] = from instanceof Date && to instanceof Date ? round((to.getTime() - from.getTime()) / HOUR) : null;
        }
        return out;
      }),
    };
  }

  private async names(rows: ExportRow[]) {
    const emails = new Set<string>();
    for (const row of rows) for (const key of PEOPLE) if (typeof row[key] === 'string') emails.add(row[key]);
    if (!emails.size) return new Map<string, string>();
    const people = await this.db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(and(inOrg(users.orgId), inArray(users.email, [...emails])));
    // Two people of one name are told apart by their address.
    const twice = new Set(people.map((p) => p.name).filter((n, i, all) => all.indexOf(n) !== i));
    return new Map(people.map((p) => [p.email, twice.has(p.name) ? `${p.name} (${p.email})` : p.name]));
  }

  private pick(columns: ReportColumn[], key: string) {
    const column = columns.find((c) => c.key === key);
    if (!column) throw new BadRequestException(`The report uses a column you can’t see, or that’s gone: ${sentence(key).toLowerCase()}`);
    return column;
  }

  private list(d: ReportDefinition, all: ReportColumn[], rows: ExportRow[], most: number): ReportResult {
    const columns = d.columns.map((key) => this.pick(all, key));
    if (d.sort) {
      const { key, dir } = d.sort;
      this.pick(all, key);
      rows = rows.toSorted((a, b) => {
        const [x, y] = [a[key], b[key]].map((v) => (v === undefined || v === '' ? null : v));
        // Nothing to compare goes last, whichever way it's sorted.
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
        const order = typeof x === 'number' && typeof y === 'number' ? x - y : cellText(x).localeCompare(cellText(y), 'en', { numeric: true, sensitivity: 'base' });
        return dir === 'asc' ? order : -order;
      });
    }
    const ref = REF[d.table] ?? 'number';
    const shown = rows.slice(0, most === Infinity ? undefined : most);
    return {
      kind: 'list',
      columns,
      total: rows.length,
      rows: shown.map((row) => ({ ref: cellText(row[ref]), cells: columns.map((c) => plain(row[c.key], most === Infinity)) })),
    };
  }

  private summary(d: ReportDefinition, all: ReportColumn[], rows: ExportRow[]): ReportResult {
    const by = this.pick(all, d.groupBy);
    const of = d.measure === 'count' ? null : this.pick(all, d.measureOf);
    if (of && of.kind !== 'number') throw new BadRequestException(`${of.label} isn’t a number`);
    const dated = by.kind === 'date' || by.kind === 'day';
    const groups = new Map<string, { label: string; count: number; sum: number; n: number }>();
    const every = { count: 0, sum: 0, n: 0 };
    for (const row of rows) {
      const value = row[by.key];
      const key = dated ? periodOf(value, d.period) : cellText(value).trim().slice(0, LONG_TEXT);
      const group = groups.get(key) ?? { label: key ? (dated ? periodName(key, d.period) : key) : 'None', count: 0, sum: 0, n: 0 };
      groups.set(key, group);
      const number = of ? row[of.key] : null;
      for (const g of [group, every]) {
        g.count++;
        if (typeof number === 'number') {
          g.sum += number;
          g.n++;
        }
      }
    }
    const measured = (g: { count: number; sum: number; n: number }) => (d.measure === 'count' ? g.count : d.measure === 'sum' ? round(g.sum) : g.n ? round(g.sum / g.n) : 0);
    const sorted = [...groups].map(([key, g]) => ({ key, label: g.label, value: measured(g), count: g.count }));
    // Time runs forwards; everything else is biggest first. Records without the value come last.
    sorted.sort((a, b) => Number(!a.key) - Number(!b.key) || (dated ? a.key.localeCompare(b.key) : b.value - a.value || a.label.localeCompare(b.label)));
    return {
      kind: 'summary',
      by: by.label,
      measure: !of ? 'Records' : `${d.measure === 'sum' ? 'Total' : 'Average'} ${of.label.charAt(0).toLowerCase()}${of.label.slice(1)}`,
      total: rows.length,
      value: measured(every),
      rows: sorted.map(({ key: _, ...r }) => r),
    };
  }
}

/** A cell as the page gets it. Long text is cut unless it goes in a file. */
function plain(value: Cell, whole: boolean): ReportCell {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const text = cellText(value);
  return whole || text.length <= LONG_TEXT ? text : `${text.slice(0, LONG_TEXT)}…`;
}

/** The first day of the period a date is in, as YYYY-MM-DD; '' for no date. */
function periodOf(value: Cell, period: ReportDefinition['period']) {
  const day = value instanceof Date ? dayIn(value) : typeof value === 'string' ? value.slice(0, 10) : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || period === 'day') return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '';
  if (period === 'month') return `${day.slice(0, 7)}-01`;
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() - ((at.getUTCDay() + 6) % 7));
  return at.toISOString().slice(0, 10);
}
const periodName = (first: string, period: ReportDefinition['period']) => {
  const at = new Date(`${first}T00:00:00Z`);
  return period === 'month' ? monthName.format(at) : period === 'week' ? `Week of ${dayName.format(at)}` : dayName.format(at);
};
