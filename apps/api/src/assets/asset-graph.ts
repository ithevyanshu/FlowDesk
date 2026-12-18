// How assets hang together: what an asset reaches, and what stops when it does. Pure functions.
import type { AssetRelation, CatalogField } from '../database/schema.js';

export interface Relation {
  fromId: string;
  toId: string;
  type: AssetRelation;
}

/** Relations that carry an outage: a server's down, so what runs on it is too. A connection alone doesn't. */
export const CARRIES_IMPACT: readonly AssetRelation[] = ['depends_on', 'runs_on'];

/** A walk in steps: `next` loads the relations of the newest assets, `pick` says which to follow. Loops end it. */
export async function walk(
  start: readonly string[],
  next: (ids: string[]) => Promise<Relation[]>,
  pick: (relation: Relation, from: ReadonlySet<string>) => string | null,
  { steps, limit }: { steps: number; limit: number },
) {
  /** Each asset reached, and the one it was reached from. */
  const via = new Map<string, string | null>(start.map((id) => [id, null]));
  const relations = new Map<string, Relation>();
  let edge = [...start];
  for (let step = 0; step < steps && edge.length && via.size < limit; step++) {
    const from = new Set(edge);
    const found: string[] = [];
    for (const r of await next(edge)) {
      const id = pick(r, from);
      if (!id) continue;
      relations.set(`${r.fromId}:${r.toId}:${r.type}`, r);
      if (via.has(id) || via.size >= limit) continue;
      via.set(id, id === r.fromId ? r.toId : r.fromId);
      found.push(id);
    }
    edge = found;
  }
  return { via, relations: [...relations.values()].filter((r) => via.has(r.fromId) && via.has(r.toId)) };
}

/**
 * An asset's values for its class's fields: only those fields, as their types expect. Says what's
 * wrong instead of throwing.
 */
export function readAttributes(fields: readonly CatalogField[], given: Record<string, unknown>): { values: Record<string, unknown> } | { error: string } {
  const values: Record<string, unknown> = {};
  for (const f of fields) {
    const raw = given[f.key];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (value === undefined || value === null || value === '' || (f.type === 'checkbox' && value === false && f.required)) {
      if (f.required) return { error: `Required: ${f.label}` };
      continue;
    }
    if (f.type === 'number') {
      const n = Number(value);
      if (!Number.isFinite(n)) return { error: `${f.label} must be a number` };
      values[f.key] = n;
    } else if (f.type === 'checkbox') {
      const text = typeof value === 'string' || typeof value === 'boolean' ? String(value) : '';
      const yes = /^(true|yes|y|1)$/i.test(text);
      if (!yes && !/^(false|no|n|0)$/i.test(text)) return { error: `${f.label} must be yes or no` };
      values[f.key] = yes;
    } else if (typeof value !== 'string' || value.length > 4000) return { error: `${f.label} must be text` };
    else if (f.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)))) return { error: `${f.label} must be a date, such as 2026-01-31` };
    else if (f.type === 'select' && !f.options?.includes(value)) return { error: `${f.label} must be one of ${f.options?.join(', ')}` };
    else values[f.key] = value;
  }
  return { values };
}
