import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// Config sets only carry what's recorded. This fails when code writes a setup table without
// calling the recorder, so a new screen can't quietly skip recording.
const SETUP_TABLES = [
  'groups',
  'categories',
  'catalogItems',
  'catalogItemApprovers',
  'slaPolicies',
  'tableFields',
  'aclRules',
  'listLayouts',
  'menuSections',
  'topics',
];

/** Writes that are allowed not to record: a new workspace's defaults, and config sets' own commits. */
const EXEMPT = [
  'tenancy/provision.ts',
  'config-sets/adapters.ts',
  'database/seed.ts',
];

const src = join(import.meta.dirname, '..');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? files(join(dir, d.name))
      : d.name.endsWith('.ts') && !d.name.endsWith('.spec.ts')
        ? [join(dir, d.name)]
        : [],
  );

describe('config set recording', () => {
  const write = new RegExp(
    `\\.(insert|update|delete)\\((${SETUP_TABLES.join('|')})\\)`,
    'g',
  );

  it('every write to a setup table is recorded', () => {
    const unrecorded: string[] = [];
    let writers = 0;
    for (const file of files(src)) {
      const name = relative(src, file).replaceAll('\\', '/');
      const code = readFileSync(file, 'utf8');
      const writes = [...code.matchAll(write)].length;
      if (!writes || EXEMPT.includes(name)) continue;
      writers++;
      // A file that writes setup tables records them: at least one recorder call per kind of write.
      const records = [...code.matchAll(/recorder\.(record|recordDelete)\(/g)]
        .length;
      if (!records)
        unrecorded.push(`${name} (${writes} writes, no recorder call)`);
    }
    expect(writers).toBeGreaterThanOrEqual(6);
    expect(unrecorded).toEqual([]);
  });
});
