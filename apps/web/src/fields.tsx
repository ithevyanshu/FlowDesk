import { createContext, useContext, useMemo } from 'react'
import { formatDate, KB_STATUS_LABEL, STATUS_LABEL, SUBTASK_STATUS_LABEL } from './api'
import type { Column } from './ListTable'

/** The tables admins can shape (Tables in Administration). */
export type CustomTable = 'incidents' | 'requests' | 'subtasks' | 'problems' | 'changes' | 'assets' | 'companies' | 'contacts' | 'deals' | 'users' | 'groups' | 'categories' | 'catalog' | 'knowledge' | 'slas'
export type CustomFieldType = 'text' | 'textarea' | 'number' | 'date' | 'checkbox' | 'choice'
export const FIELD_TYPE_LABEL: Record<CustomFieldType, string> = {
  text: 'Text',
  textarea: 'Long text',
  number: 'Number',
  date: 'Date',
  checkbox: 'Yes or no',
  choice: 'Choice',
}

/** What any field holds, built in or added. */
export type FieldKind = CustomFieldType | 'datetime' | 'reference' | 'list'
/** A field's type in words: "Reference to Users". */
export const kindLabel = (f: TableField) =>
  f.kind === 'reference' ? `Reference to ${f.ref?.toLowerCase() ?? 'a record'}` : f.kind === 'datetime' ? 'Date and time' : f.kind === 'list' ? 'List' : FIELD_TYPE_LABEL[f.kind]

export interface FieldStateRule {
  mandatory?: boolean
  hidden?: boolean
}

export interface TableField {
  key: string
  label: string
  builtIn: boolean
  /** Always shown and filled: its settings can't change. */
  core: boolean
  type?: CustomFieldType
  kind: FieldKind
  /** References: what they lead to. */
  ref?: string
  /** Kept by FlowDesk: nothing to set. */
  fixed: boolean
  /** Lists carry its value in a row's `more`, so they can show, sort and filter by it. */
  listed: boolean
  /** Built-in choices on lists: the values. */
  choices?: string[]
  options: string[]
  help: string
  onCreate: boolean
  onUpdate: boolean
  active: boolean
  mandatory: boolean
  hidden: boolean
  states: Record<string, FieldStateRule>
}

export interface TableInfo {
  label: string
  states: string[]
  fields: TableField[]
}

export type Tables = Partial<Record<CustomTable, TableInfo>>

export const FieldsContext = createContext<{ tables: Tables; reload: () => void }>({ tables: {}, reload: () => {} })

export const useTables = () => useContext(FieldsContext)

/**
 * How a field stands in a state: the API applies the same rule (field-catalog.ts).
 * Off: neither shown nor asked for. Mandatory beats hidden.
 */
export function fieldState(f: TableField, state?: string | null) {
  if (f.core) return { active: true, mandatory: true, hidden: false }
  if (!f.active) return { active: false, mandatory: false, hidden: true }
  const rule = (state && f.states[state]) || {}
  const mandatory = rule.mandatory ?? f.mandatory
  return { active: true, mandatory, hidden: !mandatory && (rule.hidden ?? f.hidden) }
}

/**
 * A form's view of its table in a state: whether to show a built-in field, whether it's
 * required, and the added columns to show. Until the fields load, everything shows as built.
 */
export function useFields(table: CustomTable, state?: string | null) {
  const info = useTables().tables[table]
  return useMemo(() => {
    const fields = info?.fields ?? []
    const byKey = new Map(fields.map((f) => [f.key, f]))
    const status = (key: string) => {
      const f = byKey.get(key)
      return f ? fieldState(f, state) : { active: true, mandatory: false, hidden: false }
    }
    return {
      info,
      show: (key: string) => !status(key).hidden,
      required: (key: string) => status(key).mandatory,
      /** Added columns the form shows in this state. */
      custom: fields.filter((f) => !f.builtIn && !fieldState(f, state).hidden),
    }
  }, [info, state])
}

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

/** An added column's value as text, for lists and read-only facts. */
export function formatCustom(f: TableField, value: unknown): string {
  if (value === undefined || value === null || value === '') return ''
  if (f.type === 'checkbox') return value ? 'Yes' : 'No'
  if (f.type === 'date' && typeof value === 'string') return DATE.format(new Date(`${value}T00:00:00`))
  if (f.type === 'number' && typeof value === 'number') return value.toLocaleString()
  return String(value)
}

const CHOICE_LABEL: Record<string, string> = { with_issues: 'Done, with issues', internal: 'Only people here', customers: 'Customers too' }
/** A built-in choice as people read it: 'backed_out' -> 'Backed out'. */
export const choiceLabel = (value: string) => CHOICE_LABEL[value] ?? (value.charAt(0).toUpperCase() + value.slice(1)).replace(/_/g, ' ')

const none = <span className="muted">None</span>
/** The rest of a table's own fields, for lists whose usual columns leave them out. */
function listedColumns<T extends { more?: Record<string, unknown> }>(info: TableInfo | undefined): Column<T>[] {
  return (info?.fields ?? [])
    // Every list has a Sys ID column already.
    .filter((f) => f.listed && f.active && f.key !== 'sys_id')
    .map((f): Column<T> => {
      const base = { key: f.key, label: f.label, default: false }
      const value = (row: T) => row.more?.[f.key]
      if (f.kind === 'datetime') return { ...base, className: 'when', render: (r) => (value(r) ? formatDate(String(value(r))) : none), sortValue: (r) => (value(r) as string | null) ?? null }
      if (f.kind === 'number') return { ...base, className: 'num', render: (r) => (value(r) as number | null) ?? none, sortValue: (r) => (value(r) as number | null) ?? null }
      if (f.kind === 'checkbox') return { ...base, render: (r) => (value(r) ? 'Yes' : 'No') }
      if (f.kind === 'choice') return { ...base, render: (r) => (value(r) ? choiceLabel(String(value(r))) : none) }
      return { ...base, className: f.kind === 'textarea' ? 'clip' : undefined, render: (r) => (value(r) ? <span title={f.kind === 'textarea' ? String(value(r)) : undefined}>{String(value(r))}</span> : none) }
    })
}

/** List columns for the rest of a table's fields and the ones admins added: off by default, a list editor picks them. */
export function customColumns<T extends { custom?: Record<string, unknown>; more?: Record<string, unknown> }>(info: TableInfo | undefined): Column<T>[] {
  const added = (info?.fields ?? [])
    .filter((f) => !f.builtIn && f.active)
    .map((f) => ({
      key: `custom.${f.key}`,
      label: f.label,
      default: false,
      render: (row: T) => formatCustom(f, row.custom?.[f.key]) || none,
    }))
  return [...listedColumns<T>(info), ...added]
}

/** Reads the added columns from a submitted form: blank clears a value. `prefix` as CustomInputs was given it. */
export function readCustom(form: FormData, fields: TableField[], prefix = 'custom') {
  const out: Record<string, unknown> = {}
  for (const f of fields) {
    const name = `${prefix}.${f.key}`
    if (f.type === 'checkbox') {
      out[f.key] = form.has(name)
      continue
    }
    const raw = String(form.get(name) ?? '').trim()
    out[f.key] = raw === '' ? null : f.type === 'number' ? Number(raw) : raw
  }
  return out
}

/** Where each table's own records are listed. */
export const TABLE_LIST: Record<CustomTable, string> = {
  incidents: '/incidents',
  requests: '/requests',
  subtasks: '/subtasks',
  problems: '/problems',
  changes: '/changes',
  assets: '/assets',
  companies: '/crm/companies',
  contacts: '/crm/contacts',
  deals: '/crm/deals',
  users: '/users',
  groups: '/groups',
  categories: '/categories',
  catalog: '/catalog',
  knowledge: '/kb',
  slas: '/slas',
}

export const STATE_LABEL: Record<string, string> = { investigating: 'Investigating', known_error: 'Known error', assess: 'Assess', authorize: 'Authorize', scheduled: 'Scheduled', implement: 'Implement', review: 'Review', in_use: 'In use', in_stock: 'In stock', retired: 'Retired', prospect: 'Prospect', customer: 'Customer', former: 'Former customer', won: 'Won', lost: 'Lost', ...STATUS_LABEL, ...SUBTASK_STATUS_LABEL, ...KB_STATUS_LABEL }
/** A state's name in a sentence: 'In progress' -> 'in progress'. */
export const stateName = (state: string) => (STATE_LABEL[state] ?? state).toLowerCase()

/** What a field's per-state rules say, in a line. */
export function stateSummary(f: TableField) {
  const parts: string[] = []
  for (const [state, rule] of Object.entries(f.states)) {
    const name = stateName(state)
    if (rule.mandatory === true) parts.push(`mandatory when ${name}`)
    if (rule.mandatory === false) parts.push(`optional when ${name}`)
    if (rule.hidden === true) parts.push(`hidden when ${name}`)
    if (rule.hidden === false) parts.push(`shown when ${name}`)
  }
  return parts.join(', ')
}

/** A field with settings of its own: off, mandatory, hidden or set per state. */
export const isShaped = (f: TableField) => !f.core && (!f.active || f.mandatory || f.hidden || Object.keys(f.states).length > 0)
