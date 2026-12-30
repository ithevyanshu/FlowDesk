import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { INSIDE_ROLES } from '../database/schema.js';
import { joinsGroups, type Role } from './user.js';
import { normalizeEmail } from './normalize-email.js';

/** Most rows one import takes: a team, not a directory sync. */
export const MAX_ROWS = 500;

/**
 * Splits CSV text into rows of fields (RFC 4180: quoted fields may hold commas, quotes
 * written twice, and line breaks). Blank lines are dropped.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, ''); // Excel's byte-order mark
  const endRow = () => {
    row.push(field);
    if (row.some((f) => f.trim())) rows.push(row);
    row = [];
    field = '';
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      endRow();
    } else field += c;
  }
  endRow();
  return rows;
}

export interface ImportRow {
  /** The line in the file, counting the header as 1. */
  line: number;
  name: string;
  email: string;
  roles: Role[];
  group: string | null;
}
export interface ImportProblem {
  line: number;
  email?: string;
  message: string;
}

const emailSchema = z.email();

/**
 * Reads the import file: a header with `name` and `email`, optionally `roles`
 * (separated by `;`, default requester) and `group` (one group, staff only).
 * Returns the rows, or every problem found, so the admin fixes the file once.
 */
export function readImport(text: string, groupNames: string[]): { rows: ImportRow[]; problems: ImportProblem[] } {
  const [header, ...body] = parseCsv(text);
  if (!header) return { rows: [], problems: [{ line: 1, message: 'The file is empty' }] };
  const columns = header.map((h) => h.trim().toLowerCase());
  const at = (name: string) => columns.indexOf(name);
  const missing = ['name', 'email'].filter((c) => at(c) < 0);
  if (missing.length) return { rows: [], problems: [{ line: 1, message: `The header needs ${missing.join(' and ')} columns` }] };
  if (body.length > MAX_ROWS) return { rows: [], problems: [{ line: 1, message: `At most ${MAX_ROWS} people per import` }] };

  const groupsByName = new Map(groupNames.map((g) => [g.toLowerCase(), g]));
  const seen = new Map<string, number>();
  const rows: ImportRow[] = [];
  const problems: ImportProblem[] = [];
  body.forEach((fields, i) => {
    const line = i + 2;
    const get = (c: string) => (at(c) < 0 ? '' : (fields[at(c)] ?? '').trim());
    const name = get('name');
    const rawEmail = get('email');
    const bad = (message: string) => problems.push({ line, email: rawEmail || undefined, message });

    if (!name) return bad('Name is missing');
    if (name.length > 200) return bad('Name is longer than 200 characters');
    if (!emailSchema.safeParse(rawEmail).success) return bad(rawEmail ? 'Email is not valid' : 'Email is missing');
    const email = normalizeEmail(rawEmail);
    if (seen.has(email)) return bad(`Same email as line ${seen.get(email)}`);
    seen.set(email, line);

    const roleWords = get('roles').toLowerCase().split(/[;|]/).map((r) => r.trim()).filter(Boolean);
    const unknown = roleWords.filter((r) => !(INSIDE_ROLES as readonly string[]).includes(r));
    if (unknown.length) return bad(`Unknown role ${unknown.join(', ')}: use ${INSIDE_ROLES.join(', ')}`);
    const roles = (roleWords.length ? [...new Set(roleWords)] : ['requester']) as Role[];

    const groupName = get('group');
    let group: string | null = null;
    if (groupName) {
      group = groupsByName.get(groupName.toLowerCase()) ?? null;
      if (!group) return bad(`No group called ${groupName}`);
      if (!joinsGroups({ roles })) return bad('Only agents, managers, admins and problem, change or asset managers join a group');
    }
    rows.push({ line, name, email, roles, group });
  });
  return { rows, problems };
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/l/I

/** A temporary password to hand over once: 16 random characters in groups of four. */
export function temporaryPassword() {
  const chars = Array.from({ length: 16 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return chars.match(/.{4}/g)!.join('-');
}
