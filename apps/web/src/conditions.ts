// Condition filters, written as an encoded query the way ServiceNow writes them:
//   priority=P1^ORpriority=P2^status=new
// ^ joins with AND, ^OR joins with OR (binding to the condition before it). The API reads the
// same format (apps/api/src/conditions/conditions.ts) and checks every field, operator and value.
import { choiceLabel, formatCustom, type TableInfo } from './fields'

export type FilterKind = 'text' | 'choice' | 'number' | 'date' | 'day' | 'boolean'

export interface FilterField {
  key: string
  label: string
  kind: FilterKind
  /** Choice fields: the values and how they read. */
  choices?: { value: string; label: string }[]
}

export type FilterOperator =
  | '='
  | '!='
  | 'LIKE'
  | 'NOTLIKE'
  | 'STARTSWITH'
  | 'ENDSWITH'
  | 'ISEMPTY'
  | 'ISNOTEMPTY'
  | 'IN'
  | 'NOTIN'
  | '<'
  | '<='
  | '>'
  | '>='
  | 'ON'
  | 'BEFORE'
  | 'AFTER'
  | 'LASTDAYS'
  | 'NEXTDAYS'
  | 'OLDERDAYS'
  | 'OLDERHOURS'

/** Longest first, so a term is read with the right one (<= before <). */
const BY_LENGTH: FilterOperator[] = ['ISNOTEMPTY', 'STARTSWITH', 'OLDERHOURS', 'OLDERDAYS', 'ENDSWITH', 'LASTDAYS', 'NEXTDAYS', 'ISEMPTY', 'NOTLIKE', 'BEFORE', 'NOTIN', 'AFTER', 'LIKE', 'IN', 'ON', '!=', '<=', '>=', '=', '<', '>']

export const OPERATOR_LABEL: Record<FilterOperator, string> = {
  '=': 'is',
  '!=': 'is not',
  LIKE: 'contains',
  NOTLIKE: 'does not contain',
  STARTSWITH: 'starts with',
  ENDSWITH: 'ends with',
  ISEMPTY: 'is empty',
  ISNOTEMPTY: 'is not empty',
  IN: 'is one of',
  NOTIN: 'is not one of',
  '<': 'is less than',
  '<=': 'is at most',
  '>': 'is more than',
  '>=': 'is at least',
  ON: 'on',
  BEFORE: 'before',
  AFTER: 'after',
  LASTDAYS: 'in the last',
  NEXTDAYS: 'in the next',
  OLDERDAYS: 'older (days)',
  OLDERHOURS: 'older (hours)',
}

export const OPERATORS_FOR: Record<FilterKind, FilterOperator[]> = {
  text: ['=', '!=', 'LIKE', 'NOTLIKE', 'STARTSWITH', 'ENDSWITH', 'ISEMPTY', 'ISNOTEMPTY'],
  choice: ['=', '!=', 'IN', 'NOTIN', 'ISEMPTY', 'ISNOTEMPTY'],
  number: ['=', '!=', '<', '<=', '>', '>=', 'ISEMPTY', 'ISNOTEMPTY'],
  date: ['ON', 'BEFORE', 'AFTER', 'LASTDAYS', 'NEXTDAYS', 'OLDERDAYS', 'OLDERHOURS', 'ISEMPTY', 'ISNOTEMPTY'],
  day: ['ON', 'BEFORE', 'AFTER', 'LASTDAYS', 'NEXTDAYS', 'OLDERDAYS', 'ISEMPTY', 'ISNOTEMPTY'],
  boolean: ['='],
}

/** The operators that take no value. */
export const NO_VALUE: FilterOperator[] = ['ISEMPTY', 'ISNOTEMPTY']

/** The date operators that take a length of time from now, and what it's counted in. */
export const TIME_SPAN: Partial<Record<FilterOperator, 'day' | 'hour'>> = { LASTDAYS: 'day', NEXTDAYS: 'day', OLDERDAYS: 'day', OLDERHOURS: 'hour' }

export interface Condition {
  field: string
  op: FilterOperator
  value: string
  /** Joined to the condition before it by OR rather than AND. */
  or: boolean
}

/** Writes conditions as an encoded query. A ^ can't appear in a value: it would end the condition. */
export const encodeConditions = (conditions: Condition[]) =>
  conditions.map((c, i) => `${i > 0 && c.or ? 'OR' : ''}${c.field}${c.op}${c.value.replace(/\^/g, '')}`).join('^')

/** Reads an encoded query against a list's fields, skipping anything it can't read. */
export function decodeConditions(encoded: string | null | undefined, fields: FilterField[]): Condition[] {
  if (!encoded) return []
  const keys = fields.map((f) => f.key).sort((a, b) => b.length - a.length)
  const out: Condition[] = []
  encoded
    .split('^')
    .filter(Boolean)
    .forEach((raw, i) => {
      const or = i > 0 && raw.startsWith('OR')
      const term = or ? raw.slice(2) : raw
      let op: FilterOperator | undefined
      const key = keys.find((k) => term.startsWith(k) && (op = BY_LENGTH.find((o) => term.startsWith(o, k.length))))
      if (key && op) out.push({ field: key, op, value: term.slice(key.length + op.length), or: or && out.length > 0 })
    })
  return out
}

/** A condition as a person reads it: "Priority is P1", "Opened in the last 7 days". */
export function describeCondition(c: Condition, fields: FilterField[]): string {
  const field = fields.find((f) => f.key === c.field)
  const label = field?.label ?? c.field
  if (NO_VALUE.includes(c.op)) return `${label} ${OPERATOR_LABEL[c.op]}`
  const unit = TIME_SPAN[c.op]
  if (unit) {
    const span = `${c.value} ${unit}${c.value === '1' ? '' : 's'}`
    return `${label} ${c.op === 'LASTDAYS' ? `in the last ${span}` : c.op === 'NEXTDAYS' ? `in the next ${span}` : `more than ${span} ago`}`
  }
  const name = (v: string) => field?.choices?.find((x) => x.value === v)?.label ?? v
  const value =
    field?.kind === 'boolean'
      ? c.value === 'true'
        ? 'yes'
        : 'no'
      : c.op === 'IN' || c.op === 'NOTIN'
        ? c.value.split(',').map(name).join(', ')
        : name(c.value)
  return `${label} ${OPERATOR_LABEL[c.op]} ${value}`
}

/**
 * Splits conditions into the groups the breadcrumb shows: each group's conditions are joined
 * by OR, and the groups by AND.
 */
export function groupConditions(conditions: Condition[]): Condition[][] {
  const groups: Condition[][] = []
  for (const c of conditions) {
    if (c.or && groups.length) groups[groups.length - 1].push(c)
    else groups.push([c])
  }
  return groups
}

/** Whether a value a list shows on screen meets a condition. Text compares without case. */
function meets(c: Condition, raw: string | number | null | undefined): boolean {
  const empty = raw === null || raw === undefined || raw === ''
  if (c.op === 'ISEMPTY') return empty
  if (c.op === 'ISNOTEMPTY') return !empty
  if (typeof raw === 'number' || (c.op.match(/^[<>]=?$/) && !empty && Number.isFinite(Number(raw)))) {
    const n = Number(raw)
    const v = Number(c.value)
    if (c.op === '=') return n === v
    if (c.op === '!=') return n !== v
    if (c.op === '<') return n < v
    if (c.op === '<=') return n <= v
    if (c.op === '>') return n > v
    if (c.op === '>=') return n >= v
  }
  if (empty) return c.op === '!=' || c.op === 'NOTLIKE' || c.op === 'NOTIN'
  const text = String(raw).toLowerCase()
  const value = c.value.toLowerCase()
  switch (c.op) {
    case '=':
      return text === value
    case '!=':
      return text !== value
    case 'LIKE':
      return text.includes(value)
    case 'NOTLIKE':
      return !text.includes(value)
    case 'STARTSWITH':
      return text.startsWith(value)
    case 'ENDSWITH':
      return text.endsWith(value)
    case 'IN':
      return value.split(',').includes(text)
    case 'NOTIN':
      return !value.split(',').includes(text)
    default:
      return false
  }
}

/** Filters rows on screen: `valueOf` gives what a row shows for a field. */
export function filterRows<T>(rows: T[], conditions: Condition[], valueOf: (row: T, field: string) => string | number | null | undefined): T[] {
  if (!conditions.length) return rows
  const groups = groupConditions(conditions)
  return rows.filter((row) => groups.every((g) => g.some((c) => meets(c, valueOf(row, c.field)))))
}

/** A list's own filter fields, then the rest of its table's fields and the ones admins added, by the keys the API knows. */
export function withTableFields(own: FilterField[], info: TableInfo | undefined): FilterField[] {
  const taken = new Set(own.map((f) => f.key))
  const more = (info?.fields ?? [])
    .filter((f) => (f.listed || !f.builtIn) && f.active && !taken.has(f.key))
    .map((f): FilterField => {
      if (f.kind === 'datetime') return { key: f.key, label: f.label, kind: 'date' }
      if (f.builtIn && f.kind === 'choice') return { key: f.key, label: f.label, kind: 'choice', choices: (f.choices ?? []).map((c) => ({ value: c, label: choiceLabel(c) })) }
      if (f.builtIn && f.kind === 'checkbox') return { key: f.key, label: f.label, kind: 'boolean' }
      if (f.type === 'number') return { key: f.key, label: f.label, kind: 'number' }
      if (f.type === 'date') return { key: f.key, label: f.label, kind: 'day' }
      if (f.type === 'checkbox') return { key: f.key, label: f.label, kind: 'boolean' }
      if (f.type === 'choice') return { key: f.key, label: f.label, kind: 'choice', choices: f.options.map((o) => ({ value: o, label: formatCustom(f, o) || o })) }
      return { key: f.key, label: f.label, kind: 'text' }
    })
  return [...own, ...more]
}
