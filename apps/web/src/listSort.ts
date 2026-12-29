import { Children, isValidElement, type ReactNode } from 'react'
import type { Column, SortState } from './ListTable'

/** The next order after clicking a column's name: ascending first, then descending, and back. */
export const nextSort = (current: SortState | null | undefined, key: string): SortState =>
  current?.key === key && current.dir === 'asc' ? { key, dir: 'desc' } : { key, dir: 'asc' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A record's Sys ID: its uuid `id`. */
export const sysIdOf = (row: unknown): string | undefined => {
  const id = (row as { id?: unknown } | null)?.id
  return typeof id === 'string' && UUID.test(id) ? id : undefined
}

/** A record's number (INC0001001, TASK0001001), where it has one. */
export const numberOf = (row: unknown): string | undefined => {
  const n = (row as { number?: unknown } | null)?.number
  return typeof n === 'string' && n ? n : undefined
}

/** The plain text a cell shows, for sorting on screen. */
export function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (isValidElement<{ children?: ReactNode }>(node)) return Children.toArray(node.props.children).map(textOf).join(' ')
  return ''
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The text a column shows for a row, for sorting, filtering and grouping on screen. */
export const cellText = <T>(column: Column<T>, row: T): string => (column.text ? column.text(row) : textOf(column.render(row))).replace(/\s+/g, ' ').trim()

/** Sorts rows by a column, on screen: numbers as numbers, text as people read it, empty last. */
export function sortRows<T>(rows: T[], column: Column<T>, dir: 'asc' | 'desc'): T[] {
  const value = (row: T) => {
    const v = column.sortValue ? column.sortValue(row) : cellText(column, row)
    return v === '' || v === undefined ? null : v
  }
  const keyed = rows.map((row, i) => ({ row, i, v: value(row) }))
  keyed.sort((a, b) => {
    if (a.v === null || b.v === null) return a.v === b.v ? a.i - b.i : a.v === null ? 1 : -1
    const order = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : collator.compare(String(a.v), String(b.v))
    return (dir === 'asc' ? order : -order) || a.i - b.i
  })
  return keyed.map((k) => k.row)
}


/** One group of rows that show the same value in a column. */
export interface RowGroup<T> {
  /** The value the rows share, as shown; '' for empty. */
  value: string
  rows: T[]
}

/** Groups rows by the text a column shows, keeping the list's order; rows with no value come last. */
export function groupRows<T>(rows: T[], column: Column<T>): RowGroup<T>[] {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const value = cellText(column, row)
    const list = groups.get(value)
    if (list) list.push(row)
    else groups.set(value, [row])
  }
  const out = [...groups].map(([value, rows]) => ({ value, rows }))
  return [...out.filter((g) => g.value), ...out.filter((g) => !g.value)]
}

/** Puts text on the clipboard; falls back to a hidden text box where the Clipboard API is refused. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const box = document.createElement('textarea')
    box.value = text
    box.setAttribute('readonly', '')
    box.style.position = 'fixed'
    box.style.opacity = '0'
    document.body.append(box)
    box.select()
    try {
      return document.execCommand('copy')
    } finally {
      box.remove()
    }
  }
}
