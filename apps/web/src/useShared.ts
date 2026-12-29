import { useEffect, useState } from 'react'
import { api } from './api'

/** Requests made just now, so widgets that show the same figures ask for them once. */
const recent = new Map<string, { at: number; answer: Promise<unknown> }>()
function shared<T>(path: string) {
  const known = recent.get(path)
  if (known && Date.now() - known.at < 1000) return known.answer as Promise<T>
  const answer = api<T>(path)
  recent.set(path, { at: Date.now(), answer })
  return answer
}

/** Loads one thing for a widget, together with any other widget that needs it. */
export function useShared<T>(path: string) {
  const [data, setData] = useState<T | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    shared<T>(path)
      .then((d) => current && (setFailed(false), setData(d)))
      .catch(() => current && setFailed(true))
    return () => {
      current = false
    }
  }, [path])
  return { data, failed }
}
