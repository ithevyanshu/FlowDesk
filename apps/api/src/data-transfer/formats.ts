// Writes rows of one table as CSV, XML or JSON. Pure: no I/O, so it's tested on its own.

export const EXPORT_FORMATS = ['csv', 'xml', 'json'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ExportColumn {
  /** Machine name: the XML element and the JSON property. Matches /^[a-z][a-z0-9_]*$/. */
  key: string;
  /** What people read: the CSV header. */
  label: string;
}

export type Cell =
  string | number | boolean | Date | null | undefined | readonly string[];
export type ExportRow = Record<string, Cell>;

export interface ExportMeta {
  table: string;
  instance: string;
  exportedAt: Date;
}

export const CONTENT_TYPES: Record<ExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  json: 'application/json; charset=utf-8',
};

/** A cell as text: dates in ISO 8601 (UTC), lists joined with "; ", nothing as empty. */
export function cellText(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.join('; ');
  return String(value as string | number | boolean);
}

/**
 * A spreadsheet runs a cell starting with = + - @, tab or carriage return as a formula
 * (CSV injection), so those get a leading apostrophe, which spreadsheets hide.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

function csvField(text: string) {
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** RFC 4180 CSV with a byte-order mark, so Excel reads it as UTF-8. Lines end in CRLF. */
export function toCsv(
  columns: readonly ExportColumn[],
  rows: readonly ExportRow[],
): string {
  const lines = [columns.map((c) => csvField(c.label)).join(',')];
  for (const row of rows)
    lines.push(
      columns
        .map((c) => {
          const cell = row[c.key];
          // A number is no formula, less than 0 or not.
          return typeof cell === 'number' ? String(cell) : csvField(cellText(cell));
        })
        .join(','),
    );
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Characters XML 1.0 can't hold at all, even escaped. */
// eslint-disable-next-line no-control-regex
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export const xmlText = (text: string) =>
  text
    .replace(XML_INVALID, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/**
 * One element per row and one per field:
 * <flowdesk table="incidents" instance="…" exported="…"><row><number>INC0001001</number>…</row></flowdesk>
 * A list (e.g. roles) is one <item> per entry; an empty cell is an empty element.
 */
export function toXml(
  columns: readonly ExportColumn[],
  rows: readonly ExportRow[],
  meta: ExportMeta,
): string {
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<flowdesk table="${xmlText(meta.table)}" instance="${xmlText(meta.instance)}" exported="${meta.exportedAt.toISOString()}" rows="${rows.length}">`,
  ];
  for (const row of rows) {
    out.push('  <row>');
    for (const { key } of columns) {
      const value = row[key];
      if (Array.isArray(value)) {
        out.push(
          value.length
            ? `    <${key}>${value.map((v) => `<item>${xmlText(v)}</item>`).join('')}</${key}>`
            : `    <${key}/>`,
        );
      } else {
        const text = cellText(value);
        out.push(
          text ? `    <${key}>${xmlText(text)}</${key}>` : `    <${key}/>`,
        );
      }
    }
    out.push('  </row>');
  }
  out.push('</flowdesk>');
  return `${out.join('\n')}\n`;
}

/** { table, instance, exportedAt, columns, rows }: rows keyed by column key, values as text or lists. */
export function toJson(
  columns: readonly ExportColumn[],
  rows: readonly ExportRow[],
  meta: ExportMeta,
): string {
  return JSON.stringify(
    {
      table: meta.table,
      instance: meta.instance,
      exportedAt: meta.exportedAt.toISOString(),
      columns,
      rows: rows.map((row) =>
        Object.fromEntries(
          columns.map(({ key }) => [
            key,
            Array.isArray(row[key])
              ? row[key]
              : row[key] === null || row[key] === undefined
                ? null
                : cellText(row[key]),
          ]),
        ),
      ),
    },
    null,
    2,
  );
}

export function write(
  format: ExportFormat,
  columns: readonly ExportColumn[],
  rows: readonly ExportRow[],
  meta: ExportMeta,
) {
  return format === 'csv'
    ? toCsv(columns, rows)
    : format === 'xml'
      ? toXml(columns, rows, meta)
      : toJson(columns, rows, meta);
}
