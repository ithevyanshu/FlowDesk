import { ChevronDown, Palette } from 'lucide-react'
import { useState } from 'react'
import { chooseTheme, THEMES, useChosenTheme } from './theme'

/** The themes in the account menu, each drawn in its own colours. They stay open while someone compares them. */
export function ThemePicker() {
  const chosen = useChosenTheme()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" role="menuitem" className="menu-item" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Palette size={16} strokeWidth={1.5} />
        Theme
        <span className="theme-now">{THEMES.find((t) => t.id === chosen)?.name ?? 'Match device'}</span>
        <ChevronDown size={16} strokeWidth={1.5} className={open ? 'theme-open' : undefined} />
      </button>
      {open && <div role="group" aria-label="Theme" className="theme-choices">
        {THEMES.map((t) => (
          <button key={t.id} type="button" role="menuitemradio" aria-checked={chosen === t.id} className="theme-choice" onClick={() => chooseTheme(t.id)}>
            <span className="theme-swatch" data-palette={t.id} aria-hidden="true" />
            {t.name}
          </button>
        ))}
        <button type="button" role="menuitemradio" aria-checked={chosen === null} className="theme-choice" onClick={() => chooseTheme(null)}>
          <span className="theme-swatch-pair" aria-hidden="true">
            <span className="theme-swatch" data-palette="light" />
            <span className="theme-swatch" data-palette="dark" />
          </span>
          Match device
        </button>
      </div>}
    </>
  )
}
