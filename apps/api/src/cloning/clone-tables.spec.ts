import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import * as auth from '../database/auth-schema.js';
import * as schema from '../database/schema.js';
import { CLONE_TABLES, NOT_CLONED } from './clone-tables.js';

// A clone is only "everything" if every table is decided: carried, or left out on purpose.
describe('clone tables', () => {
  it('every table is either cloned or listed as not cloned', () => {
    const all = (Object.values({ ...schema, ...auth }) as unknown[])
      .filter((t): t is PgTable => is(t as PgTable, PgTable))
      .map((t) => getTableConfig(t).name);
    const decided = new Set([
      ...CLONE_TABLES.map((t) => t.name),
      ...NOT_CLONED,
    ]);
    expect(all.filter((name) => !decided.has(name))).toEqual([]);
    for (const t of CLONE_TABLES)
      expect(getTableConfig(t.table).name).toBe(t.name);
  });
});
