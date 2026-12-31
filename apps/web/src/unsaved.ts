import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from './api'

/** What a record page and its edit form share about changes typed but not saved. See useUnsaved. */
export interface Unsaved {
  /** The form's React key: it starts again from the record when that changed, but not while something is typed in it. */
  key: string
  /** For the form: something in it changed. */
  mark: (form: HTMLFormElement) => void
  /** For the form: how its changes are written. Throws to say why not. */
  setWrite: (write: (form: HTMLFormElement) => Promise<unknown>) => void
  /** For the form: its changes are saved. */
  clear: () => void
  /** Before the record moves on: saves what's typed, or throws to say what's in the way. */
  saveFirst: () => Promise<void>
}

/**
 * Keeps what's typed in a record's edit form. The page reloads the record after everything done on
 * it, and its buttons change it from outside the form: neither may drop a change not saved yet.
 * `id` is the record, `version` when it last changed; `onSaved` reloads it.
 */
export function useUnsaved(id: string | undefined, version: string | undefined, onSaved: () => void): Unsaved {
  const [dirty, setDirty] = useState<string | null>(null)
  const [held, setHeld] = useState({ id, version })
  const typed = dirty !== null && dirty === id
  if (held.id !== id || (!typed && held.version !== version)) setHeld({ id, version })
  const form = useRef<HTMLFormElement | null>(null)
  const write = useRef<((form: HTMLFormElement) => Promise<unknown>) | null>(null)

  const mark = useCallback(
    (from: HTMLFormElement) => {
      form.current = from
      setDirty(id ?? null)
    },
    [id],
  )
  const setWrite = useCallback((next: (form: HTMLFormElement) => Promise<unknown>) => {
    write.current = next
  }, [])
  const clear = useCallback(() => setDirty(null), [])
  const saveFirst = useCallback(async () => {
    if (!typed || !form.current?.isConnected || !write.current) return
    if (!form.current.reportValidity()) throw new ApiError(400, 'Your changes aren’t saved yet, and one of them needs another look.')
    try {
      await write.current(form.current)
    } catch (e) {
      throw e instanceof ApiError ? new ApiError(e.status, `Your changes couldn’t be saved, so nothing else was done. ${e.message}`, e.data) : e
    }
    setDirty(null)
    // Whatever comes next may still be refused: the page shows what was saved either way.
    onSaved()
  }, [typed, onSaved])
  return { key: `${held.id}:${held.version}`, mark, setWrite, clear, saveFirst }
}

/** Tells the page how this form saves, always with what it holds now. */
export function useWrite({ setWrite }: Unsaved, write: (form: HTMLFormElement) => Promise<unknown>) {
  useEffect(() => setWrite(write))
}
