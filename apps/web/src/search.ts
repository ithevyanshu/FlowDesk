import { useCallback } from 'react'
import { useNavigate } from 'react-router'
import { api, ApiError } from './api'
import { useHere } from './nav/addresses'

/** A record a search found, and the page that opens it. */
export interface SearchHit {
  table: string
  id: string
  title: string
  number?: string
  detail?: string
  url: string
}

export interface SearchGroup {
  type: 'tickets' | 'subtasks' | 'problems' | 'changes' | 'assets' | 'companies' | 'contacts' | 'deals' | 'quotes' | 'invoices' | 'articles' | 'people'
  label: string
  items: SearchHit[]
  total?: number
  more?: string
}

export interface SearchResults {
  query: string
  /** The one record a number or Sys ID names. */
  exact: SearchHit | null
  groups: SearchGroup[]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isSysId = (text: string) => UUID.test(text.trim())

/** The record with this Sys ID that the person may open, or null. */
export async function findSysId(text: string): Promise<SearchHit | null> {
  if (!isSysId(text)) return null
  try {
    return await api<SearchHit>(`/search/sys-id/${text.trim().toLowerCase()}`)
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null
    throw e
  }
}

/**
 * For a list's search box: a pasted Sys ID opens its record. Resolves true when it did, false
 * when the text should search the list as usual.
 */
export function useOpenSysId() {
  const navigate = useNavigate()
  const here = useHere()
  return useCallback(
    async (text: string) => {
      const hit = await findSysId(text).catch(() => null)
      if (hit) navigate(here(hit.url))
      return !!hit
    },
    [navigate, here],
  )
}

const NUMBER = /^(INC|REQ|TASK|PRB|CHG|AST|ACC|OPP)\d{7,}$/i

/** The page a search's Enter opens: the one record a number or Sys ID names, else the results page. */
export async function searchTarget(q: string) {
  const text = q.trim()
  if (isSysId(text) || NUMBER.test(text)) {
    const results = await api<SearchResults>(`/search?q=${encodeURIComponent(text)}&limit=1`).catch(() => null)
    if (results?.exact) return results.exact.url
  }
  return `/search?q=${encodeURIComponent(text)}`
}
