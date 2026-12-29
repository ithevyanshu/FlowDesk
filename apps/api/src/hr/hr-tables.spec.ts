import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import * as schema from '../database/schema.js';
import { NOT_CLONED } from '../cloning/clone-tables.js';

const SRC = join(import.meta.dirname, '..');
const HR_TABLES = [
  'departments', 'employees', 'employee_private', 'employee_corrections', 'hr_log', 'hr_settings',
  'leave_types', 'leave_requests', 'leave_entries',
  'checklist_templates', 'checklists', 'checklist_tasks', 'hr_documents',
  'attendance_days', 'attendance_corrections',
  'pay_rates', 'pay_components', 'salaries', 'pay_runs', 'pay_extras', 'pay_slips',
  'goals', 'review_cycles', 'reviews',
  'job_openings', 'candidates', 'candidate_notes', 'interviews', 'interviewers',
];
/** Files outside src/hr that name one of the tables, and why that's fine. */
const DECIDED = [
  'database/schema.ts', // defines them
  'cloning/clone-tables.ts', // lists them as left out
];

const tables = Object.entries(schema as Record<string, unknown>).filter((e): e is [string, PgTable] => is(e[1] as PgTable, PgTable));
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : f.name.endsWith('.ts') ? [join(dir, f.name)] : []));

// Search, exports, history, reports and the AI tools each name the tables they read, so employee
// records stay out of all of them as long as nothing outside src/hr names theirs.
describe('employee records', () => {
  it('knows every table about employees, and leaves each out of clones', () => {
    const about = tables.filter(([, t]) => getTableConfig(t).foreignKeys.some((f) => getTableConfig(f.reference().foreignTable).name === 'employees')).map(([, t]) => getTableConfig(t).name);
    expect(about.filter((name) => !HR_TABLES.includes(name))).toEqual([]);
    expect(HR_TABLES.filter((name) => !(NOT_CLONED as readonly string[]).includes(name))).toEqual([]);
  });

  it('are read by nothing outside src/hr', () => {
    const exported = tables.filter(([, t]) => HR_TABLES.includes(getTableConfig(t).name)).map(([name]) => name);
    expect(exported).toHaveLength(HR_TABLES.length);
    const imported = new RegExp(`import[^;]*\\b(${exported.join('|')})\\b[^;]*from '[^']*database/schema\\.js'`);
    const raw = new RegExp(`\\b(from|join|into|update)\\s+"?(${HR_TABLES.join('|')})\\b|schema\\.(${exported.join('|')})\\b`, 'i');
    const found = files(SRC)
      .map((path) => ({ name: relative(SRC, path).replaceAll('\\', '/'), text: readFileSync(path, 'utf8') }))
      .filter(({ name, text }) => !name.startsWith('hr/') && !DECIDED.includes(name) && (imported.test(text) || raw.test(text)))
      .map(({ name }) => name);
    expect(found).toEqual([]);
  });
});
