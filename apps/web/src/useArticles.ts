import { useEffect, useState } from 'react'
import { api, type KbArticleSummary } from './api'

/**
 * Articles for a search, fetched a moment after typing stops. `null` while the
 * first answer is on its way. An empty `q` lists the latest articles.
 * `enabled: false` fetches nothing.
 */
export function useArticles(q: string, params: Record<string, string> = {}, { delay = 250, enabled = true } = {}) {
  const [articles, setArticles] = useState<KbArticleSummary[] | null>(null)
  const key = JSON.stringify({ q: q.trim(), ...params })
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    const timer = setTimeout(() => {
      const query = Object.fromEntries(Object.entries(JSON.parse(key) as Record<string, string>).filter(([, v]) => v))
      api<KbArticleSummary[]>(`/kb/articles?${new URLSearchParams(query)}`)
        .then((a) => !cancelled && setArticles(a))
        .catch(() => !cancelled && setArticles([]))
    }, delay)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [key, delay, enabled])
  return articles
}
