import { z } from 'zod';
import { EMPLOYMENT_TYPES, type EmploymentType } from '../database/schema.js';
import { normalizeEmail } from '../users/normalize-email.js';
import { parseCsv } from '../users/user-import.js';
import { dateProblem } from './employees.service.js';
import { EMPLOYEE_NUMBER } from './hr.schemas.js';
import { privateSchema, type PrivateDetails } from './private-details.js';

export const MAX_ROWS = 1000;

const PRIVATE_COLUMNS = {
  date_of_birth: 'dateOfBirth',
  home_address: 'homeAddress',
  emergency_name: 'emergencyName',
  emergency_relation: 'emergencyRelation',
  emergency_phone: 'emergencyPhone',
  bank_holder: 'bankHolder',
  bank_name: 'bankName',
  bank_account: 'bankAccount',
  bank_ifsc: 'bankIfsc',
  pan: 'pan',
  uan: 'uan',
  esi_number: 'esiNumber',
} as const satisfies Record<string, keyof PrivateDetails>;
const COLUMNS = ['name', 'work_email', 'work_phone', 'job_title', 'department', 'location', 'manager', 'type', 'joined_on', 'probation_ends_on', ...Object.keys(PRIVATE_COLUMNS)];

export interface EmployeeRow {
  /** The line in the file, counting the header as 1. */
  line: number;
  name: string;
  workEmail: string | null;
  workPhone: string;
  jobTitle: string;
  department: string;
  location: string;
  /** A work email, in this file or here already, or an employee number. */
  manager: string | null;
  type: EmploymentType;
  joinedOn: string | null;
  probationEndsOn: string | null;
  details: PrivateDetails;
}
export interface Problem {
  line: number;
  name?: string;
  message: string;
}

const email = z.email().max(320);
const day = z.iso.date();
const LIMITS = { name: 200, work_phone: 60, job_title: 200, department: 120, location: 200 } as const;

/** Reads the file, or says everything that's wrong with it. A problem names the column, never a private value. */
export function readEmployees(text: string): { rows: EmployeeRow[]; problems: Problem[] } {
  const fail = (message: string) => ({ rows: [], problems: [{ line: 1, message }] });
  const [header, ...body] = parseCsv(text);
  if (!header) return fail('The file is empty');
  const columns = header.map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  if (!columns.includes('name')) return fail('The header needs a name column');
  const unknown = columns.filter((c) => c && !COLUMNS.includes(c));
  if (unknown.length) return fail(`Unknown ${unknown.length === 1 ? 'column' : 'columns'} ${unknown.join(', ')}. Use ${COLUMNS.join(', ')}`);
  const twice = columns.find((c, i) => c && columns.indexOf(c) !== i);
  if (twice) return fail(`The ${twice} column is there twice`);
  if (body.length > MAX_ROWS) return fail(`At most ${MAX_ROWS} people per file`);

  const rows: EmployeeRow[] = [];
  const problems: Problem[] = [];
  const seen = new Map<string, number>();
  body.forEach((fields, i) => {
    const line = i + 2;
    const get = (c: string) => (columns.includes(c) ? (fields[columns.indexOf(c)] ?? '').trim() : '');
    const name = get('name');
    const before = problems.length;
    const bad = (message: string) => problems.push({ line, name: name || undefined, message });
    if (name.length < 2) bad('Name is missing');
    for (const [column, max] of Object.entries(LIMITS)) if (get(column).length > max) bad(`${column} is longer than ${max} characters`);
    let workEmail: string | null = null;
    if (get('work_email')) {
      if (!email.safeParse(get('work_email')).success) bad('work_email isn’t valid');
      else {
        workEmail = normalizeEmail(get('work_email'));
        if (seen.has(workEmail)) bad(`Same work email as line ${seen.get(workEmail)}`);
        else seen.set(workEmail, line);
      }
    }
    const date = (column: string) => {
      if (!get(column)) return null;
      if (!day.safeParse(get(column)).success) bad(`${column} should look like 2026-04-30`);
      return get(column);
    };
    const joinedOn = date('joined_on');
    const probationEndsOn = date('probation_ends_on');
    const order = dateProblem({ joinedOn, probationEndsOn });
    if (order) bad(order);
    const type = get('type').toLowerCase().replace(/[\s-]+/g, '_') || 'permanent';
    if (!(EMPLOYMENT_TYPES as readonly string[]).includes(type)) bad(`type should be one of ${EMPLOYMENT_TYPES.join(', ')}`);
    if (get('department') && get('department').length < 2) bad('department is too short');
    let manager: string | null = get('manager') || null;
    if (manager && EMPLOYEE_NUMBER.test(manager)) manager = manager.toUpperCase();
    else if (manager && email.safeParse(manager).success) manager = normalizeEmail(manager);
    else if (manager) bad('manager should be their work email or employee number');
    const details = privateSchema.safeParse(Object.fromEntries(Object.entries(PRIVATE_COLUMNS).flatMap(([column, key]) => (get(column) ? [[key, get(column)]] : []))));
    if (!details.success) for (const issue of details.error.issues) bad(issue.message);
    if (problems.length === before)
      rows.push({
        line,
        name,
        workEmail,
        workPhone: get('work_phone'),
        jobTitle: get('job_title'),
        department: get('department'),
        location: get('location'),
        manager,
        type: type as EmploymentType,
        joinedOn,
        probationEndsOn,
        details: details.data ?? {},
      });
  });
  return { rows, problems };
}
