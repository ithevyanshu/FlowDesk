import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import type { User } from '../api'
import { MAX_THEMES, readThemes, themeFrom, type CustomTheme } from '../customTheme'
import { getSetting, loadUserSettings, newId, setSetting } from '../dashboards'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading } from '../RecordParts'
import { chooseTheme, ownId, THEMES, useChosenTheme } from '../theme'

/** Account menu, Theme, Make your own: themes from three colours, kept with the person's settings. */
export default function Themes({ user }: { user: User }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    let current = true
    loadUserSettings(user.id)
      .then(() => current && setState('ready'))
      .catch(() => current && setState('failed'))
    return () => {
      current = false
    }
  }, [user.id])
  return (
    <section className="narrow">
      <RecordHeader title="Your themes" meta="Pick a few colours and FlowDesk works out the rest. Only you see your themes." />
      {state === 'loading' && <Loading />}
      {state === 'failed' && <ErrorLine>Could not load your settings. Reload the page to try again.</ErrorLine>}
      {state === 'ready' && <List />}
    </section>
  )
}

function List() {
  const [themes, setThemes] = useState(() => readThemes(getSetting('themes')))
  const chosen = useChosenTheme()
  const [editing, setEditing] = useState<CustomTheme | null>(() => (themes.length ? null : startFrom('light')))
  const store = (next: CustomTheme[]) => {
    setThemes(next)
    setSetting('themes', next.length ? next : null)
  }
  const save = (theme: CustomTheme) => {
    store(themes.some((t) => t.id === theme.id) ? themes.map((t) => (t.id === theme.id ? theme : t)) : [...themes, theme])
    chooseTheme(theme)
    setEditing(null)
  }
  const remove = (theme: CustomTheme) => {
    if (!confirm(`Delete the theme “${theme.name}”?`)) return
    store(themes.filter((t) => t.id !== theme.id))
    if (chosen === ownId(theme.id)) chooseTheme(null)
  }
  if (editing) return <Editor key={editing.id} theme={editing} isNew={!themes.some((t) => t.id === editing.id)} onSave={save} onCancel={themes.length ? () => setEditing(null) : undefined} />
  return (
    <>
      <ul className="link-list own-themes">
        {themes.map((t) => (
          <li key={t.id}>
            <span className="theme-swatch" style={themeFrom(t).vars as CSSProperties} aria-hidden="true" />
            <span className="link-title">{t.name}</span>
            {chosen === ownId(t.id) ? (
              <span className="muted">In use</span>
            ) : (
              <button type="button" className="link" onClick={() => chooseTheme(t)} aria-label={`Use ${t.name}`}>
                Use
              </button>
            )}
            <button type="button" className="link" onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`}>
              Edit
            </button>
            <button type="button" className="link" onClick={() => remove(t)} aria-label={`Delete ${t.name}`}>
              Delete
            </button>
          </li>
        ))}
      </ul>
      {themes.length < MAX_THEMES ? (
        <button type="button" onClick={() => setEditing(startFrom('light'))}>
          New theme
        </button>
      ) : (
        <p className="muted">You have {MAX_THEMES} themes, the most there can be. Delete one to make another.</p>
      )}
    </>
  )
}

/** A new theme with the colours of one FlowDesk comes with, read from the stylesheet. */
function startFrom(palette: string): CustomTheme {
  const probe = document.createElement('span')
  probe.dataset.palette = palette
  document.body.append(probe)
  const style = getComputedStyle(probe)
  const colour = (name: string) => style.getPropertyValue(name).trim().replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3')
  const theme = { id: newId(), name: '', background: colour('--bg'), cards: colour('--surface'), accent: colour('--accent') }
  probe.remove()
  return theme
}

const COLOURS = [
  { key: 'background', label: 'Background', hint: 'Behind everything. A dark one makes the theme dark.' },
  { key: 'cards', label: 'Cards and menus', hint: 'Panels, tables and menus.' },
  { key: 'accent', label: 'Buttons and links', hint: 'Also what’s selected.' },
] as const

function Editor({ theme, isNew, onSave, onCancel }: { theme: CustomTheme; isNew: boolean; onSave: (theme: CustomTheme) => void; onCancel?: () => void }) {
  const [draft, setDraft] = useState(theme)
  const [from, setFrom] = useState('light')
  const { dark, vars, moved } = themeFrom(draft)
  const nudged = COLOURS.filter((c) => moved[c.key]).map((c) => c.label.toLowerCase())
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSave({ ...draft, name: draft.name.trim() })
  }
  return (
    <form className="form" onSubmit={submit}>
      <h2 className="form-title">{isNew ? 'New theme' : `Edit ${theme.name}`}</h2>
      <div className="form-row">
        <label>
          Name
          <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required maxLength={30} pattern=".*\S.*" title="Give the theme a name" />
        </label>
        {isNew && (
          <label>
            Start from
            <select
              value={from}
              onChange={(e) => {
                setFrom(e.target.value)
                setDraft({ ...startFrom(e.target.value), id: draft.id, name: draft.name })
              }}
            >
              {THEMES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="theme-colours">
        {COLOURS.map((c) => (
          <label key={c.key}>
            {c.label}
            <input type="color" value={draft[c.key]} onChange={(e) => setDraft({ ...draft, [c.key]: e.target.value })} />
            <span className="hint">{c.hint}</span>
          </label>
        ))}
      </div>
      <Preview dark={dark} vars={vars} />
      <p role="status" className="muted small">
        {nudged.length > 0 && `The ${new Intl.ListFormat('en').format(nudged)} ${nudged.length === 1 ? 'colour is' : 'colours are'} a little different from what you picked, so everything stays easy to read.`}
      </p>
      <div className="actions">
        {onCancel && (
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="submit">Save and use</button>
      </div>
    </form>
  )
}

/** A corner of FlowDesk in the theme's colours. Only a picture: nothing in it can be pressed. */
function Preview({ dark, vars }: { dark: boolean; vars: ReturnType<typeof themeFrom>['vars'] }) {
  return (
    <div className="theme-preview" style={{ ...vars, colorScheme: dark ? 'dark' : 'light' } as CSSProperties} role="img" aria-label="Preview of the theme">
      <div className="theme-preview-head">
        <strong>Incidents</strong>
        <span className="button secondary">Filter</span>
        <span className="button">New incident</span>
      </div>
      <div className="theme-preview-card">
        <p>
          <span className="theme-preview-link">INC0001024</span> Printer on the second floor jams
        </p>
        <p className="muted small">Raised this morning, not assigned</p>
        <p>
          <span className="theme-preview-chosen">Selected</span> <span className="state resolved">Resolved</span> <span className="error">Overdue</span>
        </p>
        <span className="bar-track">
          <span />
        </span>
      </div>
    </div>
  )
}
