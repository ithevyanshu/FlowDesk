import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { CustomWidgetDef } from './CustomWidget'

/**
 * Editing a widget FlowDesk ships with: rename it, or, where its figures are a ticket
 * filter, start your own widget from it, which then takes its place on this dashboard.
 */
export function BuiltInWidgetEditor({
  original,
  title,
  starter,
  onRename,
  onCustomise,
  onClose,
}: {
  original: string
  title: string
  starter?: CustomWidgetDef
  onRename: (title: string | null) => void
  onCustomise: (def: CustomWidgetDef) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(title)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const next = name.trim()
    onRename(!next || next === original ? null : next)
  }

  return (
    <dialog ref={dialog} className="builder builtin-editor" onClose={onClose} aria-labelledby="builtin-title">
      <form onSubmit={submit}>
        <h2 id="builtin-title">Edit widget</h2>
        <label>
          Title
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={original} autoFocus />
          {title !== original && (
            <span className="hint">
              Originally “{original}”.{' '}
              <button type="button" className="link" onClick={() => setName(original)}>
                Use the original
              </button>
            </span>
          )}
        </label>
        <div className="builtin-customise">
          <p className="builtin-label">What it shows</p>
          {starter ? (
            <>
              <p className="muted small">Change its filter, or show it as a number, a list or a breakdown. It becomes your own widget in this place on the dashboard.</p>
              <button type="button" className="secondary" onClick={() => onCustomise({ ...starter, title: name.trim() || title })}>
                Change what it shows
              </button>
            </>
          ) : (
            <p className="muted small">This chart is built in: you can rename, move, resize or remove it. To show something else, create a widget from Add widget.</p>
          )}
        </div>
        <div className="builder-actions">
          <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit">Save</button>
        </div>
      </form>
    </dialog>
  )
}
