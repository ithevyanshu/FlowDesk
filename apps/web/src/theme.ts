import { useSyncExternalStore } from 'react'

/** Every theme, by the name kept in the browser. The colours are in index.css, under the same name; index.html repeats the dark ones. */
export const THEMES = [
  { id: 'light', name: 'Light', dark: false },
  { id: 'sand', name: 'Sand', dark: false },
  { id: 'sage', name: 'Sage', dark: false },
  { id: 'dark', name: 'Dark', dark: true },
  { id: 'graphite', name: 'Graphite', dark: true },
  { id: 'forest', name: 'Forest', dark: true },
  { id: 'plum', name: 'Plum', dark: true },
  { id: 'contrast', name: 'High contrast', dark: true },
] as const
export type ThemeId = (typeof THEMES)[number]['id']

const KEY = 'flowdesk.theme'
const media = window.matchMedia('(prefers-color-scheme: dark)')

/** The chosen theme, or null while it follows the device. */
export const chosenTheme = (): ThemeId | null => THEMES.find((t) => t.id === localStorage.getItem(KEY))?.id ?? null
const shownTheme = (): ThemeId => chosenTheme() ?? (media.matches ? 'dark' : 'light')
/** Whether the page is light or dark, whichever theme it has. */
const shownMode = () => (THEMES.find((t) => t.id === shownTheme())!.dark ? 'dark' : 'light')

const listeners = new Set<() => void>()
function show() {
  const root = document.documentElement
  root.dataset.theme = shownMode()
  root.dataset.palette = shownTheme()
  listeners.forEach((l) => l())
}
media.addEventListener('change', show)
// Another tab, such as a portal, changed it.
window.addEventListener('storage', (e) => (e.key === KEY || e.key === null) && show())

/** Null follows the device. */
export function chooseTheme(theme: ThemeId | null) {
  if (theme) localStorage.setItem(KEY, theme)
  else localStorage.removeItem(KEY)
  show()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const useChosenTheme = () => useSyncExternalStore(subscribe, chosenTheme)
export const useMode = () => useSyncExternalStore(subscribe, shownMode)
