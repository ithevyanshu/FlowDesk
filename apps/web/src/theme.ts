import { useSyncExternalStore } from 'react'
import { themeFrom, type CustomTheme, type ThemeVars } from './customTheme'

/** Every theme FlowDesk comes with, by the name kept in the browser. The colours are in index.css, under the same name; index.html repeats the dark ones. */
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
/** The colours of the chosen theme when someone made it, for index.html to paint with before anything loads. */
const OWN_KEY = 'flowdesk.theme.own'
const media = window.matchMedia('(prefers-color-scheme: dark)')

interface OwnTheme {
  id: string
  name: string
  dark: boolean
  vars: ThemeVars
}
function ownTheme(): OwnTheme | null {
  try {
    const own = JSON.parse(localStorage.getItem(OWN_KEY) ?? 'null') as OwnTheme | null
    return own?.vars && localStorage.getItem(KEY) === ownId(own.id) ? own : null
  } catch {
    return null
  }
}
export const ownId = (id: string) => `own:${id}`

const builtIn = () => THEMES.find((t) => t.id === localStorage.getItem(KEY))
/** The chosen theme's id, or null while it follows the device. */
const chosenTheme = () => {
  const own = ownTheme()
  return own ? ownId(own.id) : (builtIn()?.id ?? null)
}
const chosenName = () => ownTheme()?.name ?? builtIn()?.name ?? 'Match device'
/** Whether the page is light or dark, whichever theme it has. */
const shownMode = () => ((ownTheme() ?? builtIn())?.dark ?? media.matches ? 'dark' : 'light')

const listeners = new Set<() => void>()
function show() {
  const root = document.documentElement
  const own = ownTheme()
  root.dataset.theme = shownMode()
  root.dataset.palette = own ? 'own' : (builtIn()?.id ?? shownMode())
  for (const name of [...root.style]) if (name.startsWith('--') && root.dataset.own?.split(' ').includes(name)) root.style.removeProperty(name)
  delete root.dataset.own
  if (own) {
    for (const [name, value] of Object.entries(own.vars)) root.style.setProperty(name, value)
    root.dataset.own = Object.keys(own.vars).join(' ')
  }
  listeners.forEach((l) => l())
}
media.addEventListener('change', show)
// Another tab, such as a portal, changed it.
window.addEventListener('storage', (e) => (e.key === KEY || e.key === OWN_KEY || e.key === null) && show())

/** Null follows the device. */
export function chooseTheme(theme: ThemeId | CustomTheme | null) {
  if (theme && typeof theme === 'object') {
    const { dark, vars } = themeFrom(theme)
    localStorage.setItem(OWN_KEY, JSON.stringify({ id: theme.id, name: theme.name, dark, vars } satisfies OwnTheme))
    localStorage.setItem(KEY, ownId(theme.id))
  } else {
    if (theme) localStorage.setItem(KEY, theme)
    else localStorage.removeItem(KEY)
    localStorage.removeItem(OWN_KEY)
  }
  show()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const useChosenTheme = () => useSyncExternalStore(subscribe, chosenTheme)
export const useThemeName = () => useSyncExternalStore(subscribe, chosenName)
export const useMode = () => useSyncExternalStore(subscribe, shownMode)
