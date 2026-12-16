export type Theme = 'light' | 'dark'

const KEY = 'flowdesk.theme'
const media = () => window.matchMedia('(prefers-color-scheme: dark)')

/** The saved choice, else the system setting. */
export function currentTheme(): Theme {
  const saved = localStorage.getItem(KEY)
  if (saved === 'light' || saved === 'dark') return saved
  return media().matches ? 'dark' : 'light'
}

export function applyTheme(theme: Theme, save = true) {
  document.documentElement.dataset.theme = theme
  if (save) localStorage.setItem(KEY, theme)
}

/** Follow system changes until the user picks a theme. */
export function watchSystemTheme(onChange: (t: Theme) => void) {
  const m = media()
  const listener = () => {
    if (!localStorage.getItem(KEY)) {
      const t = m.matches ? 'dark' : 'light'
      applyTheme(t, false)
      onChange(t)
    }
  }
  m.addEventListener('change', listener)
  return () => m.removeEventListener('change', listener)
}
