import type { CatalogField } from '../database/schema.js';
import { CARRIES_IMPACT, readAttributes, walk, type Relation } from './asset-graph.js';

const all: Relation[] = [
  { fromId: 'mail', toId: 'web', type: 'runs_on' },
  { fromId: 'web', toId: 'rack', type: 'depends_on' },
  { fromId: 'rack', toId: 'mail', type: 'depends_on' },
  { fromId: 'printer', toId: 'rack', type: 'connects_to' },
];
const next = (ids: string[]) => Promise.resolve(all.filter((r) => ids.includes(r.fromId) || ids.includes(r.toId)));
const impact = (r: Relation, from: ReadonlySet<string>) => (CARRIES_IMPACT.includes(r.type) && from.has(r.toId) ? r.fromId : null);

describe('walk', () => {
  it('follows dependents step by step, and stops at a loop', async () => {
    const { via } = await walk(['rack'], next, impact, { steps: 10, limit: 100 });
    expect([...via]).toEqual([
      ['rack', null],
      ['web', 'rack'],
      ['mail', 'web'],
    ]);
  });

  it('keeps to its steps and limit', async () => {
    expect((await walk(['rack'], next, impact, { steps: 1, limit: 100 })).via.size).toBe(2);
    expect((await walk(['rack'], next, impact, { steps: 10, limit: 2 })).via.size).toBe(2);
  });
});

describe('readAttributes', () => {
  const fields: CatalogField[] = [
    { key: 'ram', label: 'Memory', type: 'number', required: true },
    { key: 'ends', label: 'Warranty ends', type: 'date' },
    { key: 'os', label: 'System', type: 'select', options: ['Linux', 'Windows'] },
  ];

  it('keeps the class’s own fields, typed', () => {
    expect(readAttributes(fields, { ram: '16', os: 'Linux', ends: '', colour: 'red' })).toEqual({ values: { ram: 16, os: 'Linux' } });
  });

  it('says what is missing or wrong', () => {
    expect(readAttributes(fields, {})).toEqual({ error: 'Required: Memory' });
    expect(readAttributes(fields, { ram: 'lots' })).toEqual({ error: 'Memory must be a number' });
    expect(readAttributes(fields, { ram: 1, ends: 'soon' })).toMatchObject({ error: expect.stringContaining('date') });
    expect(readAttributes(fields, { ram: 1, os: 'DOS' })).toMatchObject({ error: expect.stringContaining('Linux, Windows') });
  });
});
