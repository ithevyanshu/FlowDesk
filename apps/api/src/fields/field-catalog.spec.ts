import { describe, expect, it } from 'vitest';
import { getTableColumns, type Table } from 'drizzle-orm';
import * as db from '../database/schema.js';
import { effective, keyFor, mergeCustom, missingFields, TABLES, type CustomTable, type TableField } from './field-catalog.js';
import { LIST_FIELDS } from './list-fields.js';

const base = { kind: 'text' as const, fixed: false, listed: false, builtIn: false, core: false, options: [], help: '', onCreate: true, onUpdate: true, active: true, mandatory: false, hidden: false, states: {} };
const added = (key: string, label: string, more: Partial<TableField> = {}): TableField => ({ ...base, key, label, type: 'text', ...more, kind: more.type ?? 'text' });
const builtIn = (key: string, label: string, more: Partial<TableField> = {}): TableField => ({ ...base, key, label, builtIn: true, ...more });

describe('TABLES', () => {
  const SOURCE: Record<CustomTable, Table> = {
    incidents: db.tickets, requests: db.tickets, subtasks: db.subtasks, problems: db.problems, changes: db.changes, assets: db.assets, companies: db.companies,
    contacts: db.contacts, deals: db.deals, users: db.users, groups: db.groups, categories: db.categories, catalog: db.catalogItems, knowledge: db.kbArticles, slas: db.slaPolicies,
  };
  /** Never shown: whose workspace it is, where added columns are kept, and passwords. */
  const INTERNAL = ['orgId', 'custom', 'passwordHash'];
  /** Columns the two kinds of ticket share, that only one of them uses. */
  const OTHER: Partial<Record<CustomTable, string[]>> = { incidents: ['catalogItemId', 'formData', 'rejectionReason'], requests: ['problemId'], assets: ['classId'] };

  it.each(Object.keys(TABLES) as CustomTable[])('names every column of %s', (table) => {
    const { fields, fixed } = TABLES[table];
    const known = new Set([...fields, ...fixed].map((f) => f.prop));
    expect(Object.keys(getTableColumns(SOURCE[table])).filter((c) => !known.has(c) && !INTERNAL.includes(c) && !OTHER[table]?.includes(c))).toEqual([]);
    const keys = [...fields, ...fixed].map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(Object.keys(TABLES) as CustomTable[])('has a value on lists for each listed field of %s', (table) => {
    const listed = [...TABLES[table].fields, ...TABLES[table].fixed].filter((f) => f.listed).map((f) => f.key);
    const values = Object.keys((LIST_FIELDS as Partial<Record<CustomTable, object>>)[table] ?? {});
    expect(listed.filter((k) => !values.includes(k))).toEqual([]);
  });
});

describe('effective', () => {
  it('keeps core fields shown and mandatory whatever is stored', () => {
    expect(effective({ ...added('title', 'Title'), core: true, active: false, hidden: true })).toEqual({ active: true, mandatory: true, hidden: false });
  });

  it('hides a field that is off and never asks for it', () => {
    expect(effective(added('x', 'X', { active: false, mandatory: true }))).toEqual({ active: false, mandatory: false, hidden: true });
  });

  it('lets a state override the field’s own setting', () => {
    const f = added('x', 'X', { hidden: true, states: { resolved: { mandatory: true } } });
    expect(effective(f, 'new')).toMatchObject({ mandatory: false, hidden: true });
    expect(effective(f, 'resolved')).toMatchObject({ mandatory: true, hidden: false });
  });

  it('shows a mandatory field even when hidden: nobody can fill what they can’t see', () => {
    expect(effective(added('x', 'X', { mandatory: true, hidden: true }))).toMatchObject({ mandatory: true, hidden: false });
  });
});

describe('missingFields', () => {
  const fields = [
    builtIn('category', 'Category', { mandatory: true }),
    builtIn('assignee', 'Assigned to', { onCreate: false, states: { resolved: { mandatory: true } } }),
    added('u_site', 'Site', { mandatory: true }),
    added('u_cause', 'Cause', { states: { resolved: { mandatory: true } } }),
  ];

  it('names blank mandatory fields the form can set', () => {
    expect(missingFields(fields, { category: null }, {}, 'new', 'create')).toEqual(['Category', 'Site']);
    expect(missingFields(fields, { category: 'c1' }, { u_site: 'Pune' }, 'new', 'create')).toEqual([]);
  });

  it('asks for a state’s fields on the way into it', () => {
    expect(missingFields(fields, { category: 'c1', assignee: null }, { u_site: 'Pune' }, 'resolved', 'update')).toEqual(['Assigned to', 'Cause']);
  });

  it('leaves out built-in fields the form in use can’t set', () => {
    const description = builtIn('description', 'Description', { mandatory: true, onUpdate: false });
    expect(missingFields([description], { description: '' }, {}, 'assigned', 'update')).toEqual([]);
    expect(missingFields([description], { description: '' }, {}, 'new', 'create')).toEqual(['Description']);
  });
});

describe('mergeCustom', () => {
  const fields = [
    added('u_site', 'Site'),
    added('u_count', 'Count', { type: 'number' }),
    added('u_when', 'When', { type: 'date' }),
    added('u_ok', 'Checked', { type: 'checkbox' }),
    added('u_kind', 'Kind', { type: 'choice', options: ['Laptop', 'Phone'] }),
    added('u_old', 'Old', { active: false }),
  ];

  it('merges valid values over the current ones, and null clears', () => {
    const result = mergeCustom(fields, { u_site: 'Pune', u_count: 2 }, { u_site: ' Mumbai ', u_count: null, u_kind: 'Phone', u_ok: false, u_when: '2026-12-17' });
    expect(result).toEqual({ ok: true, custom: { u_site: 'Mumbai', u_kind: 'Phone', u_ok: false, u_when: '2026-12-17' } });
  });

  it('refuses unknown fields, fields that are off, and wrong types', () => {
    expect(mergeCustom(fields, {}, { u_nope: 'x' })).toMatchObject({ ok: false });
    expect(mergeCustom(fields, {}, { u_old: 'x' })).toMatchObject({ ok: false });
    expect(mergeCustom(fields, {}, { u_count: '3' })).toEqual({ ok: false, error: 'Count: a number' });
    expect(mergeCustom(fields, {}, { u_kind: 'Tablet' })).toEqual({ ok: false, error: 'Kind: one of Laptop, Phone' });
    expect(mergeCustom(fields, {}, { u_when: '17/12/2026' })).toMatchObject({ ok: false });
  });

  it('keeps the values of a field that was switched off', () => {
    expect(mergeCustom(fields, { u_old: 'kept' }, { u_site: 'Pune' })).toEqual({ ok: true, custom: { u_old: 'kept', u_site: 'Pune' } });
  });
});

describe('keyFor', () => {
  it('makes a u_ key from the label', () => {
    expect(keyFor('Asset tag (if any)')).toBe('u_asset_tag_if_any');
    expect(keyFor('✓')).toBe('u_field');
  });
});
