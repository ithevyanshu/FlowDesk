import { parseCsv } from '../users/user-import.js';

export interface CsvProblem {
  line: number;
  name: string;
  message: string;
}
/** Nobody in HR enters their own, by hand or in a file. */
export const OWN_ROW = 'This is you: someone else in HR adds yours. Take the line out';
export interface CsvResult {
  ok: boolean;
  problems: CsvProblem[];
  added: number;
}

/** The rows of a file someone brings, by its header. Problems instead when it can't be read as one. */
export function csvRows(csv: string, columns: string[], most = 5000): { rows: { line: number; at: (name: string) => string }[]; problems: CsvProblem[] } {
  const [header = [], ...lines] = parseCsv(csv);
  const names = header.map((h) => h.trim().toLowerCase());
  const missing = columns.filter((c) => !names.includes(c));
  if (missing.length) return { rows: [], problems: [{ line: 1, name: '', message: `The header row needs ${missing.join(', ')}` }] };
  if (lines.length > most) return { rows: [], problems: [{ line: 1, name: '', message: `At most ${most.toLocaleString('en')} rows at a time` }] };
  return {
    rows: lines.flatMap((row, i) => (row.every((c) => !c.trim()) ? [] : [{ line: i + 2, at: (name: string) => (row[names.indexOf(name)] ?? '').trim() }])),
    problems: [],
  };
}

/** YYYY-MM-DD, and a day that exists. */
export const isDay = (text: string) => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);
