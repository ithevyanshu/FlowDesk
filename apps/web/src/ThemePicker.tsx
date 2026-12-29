import { ChevronDown, Palette, Plus } from 'lucide-react'
import { useEffect, useState, type CSSProperties } from 'react'
import { readThemes, themeFrom, type CustomTheme } from './customTheme'
import { getSetting, loadUserSettings } from './dashboards'
import { Link } from './nav/Link'
import { chooseTheme, ownId, THEMES, useChosenTheme, useThemeName } from './theme'

/**
 * The themes in the account menu, each drawn in its own colours. They stay open while someone
 * compares them. `userId` is null for a customer, who can't make their own.
 */
export function ThemePicker({ userId }: { userId: string | null }) {
  const chosen = useChosenTheme()
  const name = useThemeName()
  const [open, setOpen] = useState(false)
  const [own, setOwn] = useState<CustomTheme[]>([])
  useEffect(() => {
    if (!open || !userId) return
    let current = true
    // Without their settings, the themes FlowDesk comes with are still there.
    loadUserSettings(userId)
      .then(() => current && setOwn(readThemes(getSetting('themes'))))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [open, userId])
  return (
    <>
      <button type="button" role="menuitem" className="menu-item" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Palette size={16} strokeWidth={1.5} />
        Theme
        <span className="theme-now">{name}</span>
        <ChevronDown size={16} strokeWidth={1.5} className={open ? 'theme-open' : undefined} />
      </button>
      {open && <div role="group" aria-label="Theme" className="theme-choices">
        {THEMES.map((t) => (
          <button key={t.id} type="button" role="menuitemradio" aria-checked={chosen === t.id} className="theme-choice" onClick={() => chooseTheme(t.id)}>
            <span className="theme-swatch" data-palette={t.id} aria-hidden="true" />
            {t.name}
          </button>
        ))}
        {own.map((t) => (
          <button key={t.id} type="button" role="menuitemradio" aria-checked={chosen === ownId(t.id)} className="theme-choice" title={t.name} onClick={() => chooseTheme(t)}>
            <span className="theme-swatch" style={themeFrom(t).vars as CSSProperties} aria-hidden="true" />
            <span className="theme-own-name">{t.name}</span>
          </button>
        ))}
        <button type="button" role="menuitemradio" aria-checked={chosen === null} className="theme-choice" onClick={() => chooseTheme(null)}>
          <span className="theme-swatch-pair" aria-hidden="true">
            <span className="theme-swatch" data-palette="light" />
            <span className="theme-swatch" data-palette="dark" />
          </span>
          Match device
        </button>
        {userId && (
          <Link role="menuitem" className="menu-item theme-make" to="/account/themes">
            <Plus size={16} strokeWidth={1.5} />
            {own.length ? 'Your themes' : 'Make your own'}
          </Link>
        )}
      </div>}
    </>
  )
}
