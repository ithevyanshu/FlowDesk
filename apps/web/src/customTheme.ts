/** A theme someone made: the three colours they chose. Everything else is worked out from them, so its text can always be read. */
export interface CustomTheme {
  id: string
  name: string
  background: string
  cards: string
  accent: string
}
export type ThemeVars = Record<`--${string}`, string>

type Rgb = [number, number, number]
const BLACK: Rgb = [0, 0, 0]
const WHITE: Rgb = [255, 255, 255]
const isColour = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const hex = (c: Rgb) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
const mix = (a: Rgb, b: Rgb, share: number) => a.map((v, i) => Math.round(v + (b[i] - v) * share)) as Rgb
/** WCAG's relative luminance and contrast ratio. */
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: Rgb, b: Rgb) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}
/** The colour nearest `c`, on its way to `towards`, that passes. */
function until(c: Rgb, towards: Rgb, passes: (c: Rgb) => boolean) {
  for (let share = 0; share < 1; share += 0.02) {
    const next = mix(c, towards, share)
    if (passes(next)) return next
  }
  return towards
}

/** What red, amber and teal are on light and on dark, as in index.css; moved only as far as a background needs. */
const MEANING = {
  light: { '--error': '#b3261e', '--p1': '#b3261e', '--p2': '#9a5410', '--teal': '#1f9c8c', '--series-1': '#1f5fbf', '--series-2': '#2aa596' },
  dark: { '--error': '#ff8a80', '--p1': '#ff8a80', '--p2': '#f2b56b', '--teal': '#5fd6c4', '--series-1': '#5b8fe6', '--series-2': '#27ab9a' },
} as const

/**
 * The whole theme. A background is moved lighter or darker where text couldn't be read on it: the
 * middle greys suit neither dark nor light text.
 */
export function themeFrom(theme: Pick<CustomTheme, 'background' | 'cards' | 'accent'>) {
  const dark = luminance(parse(theme.background)) < 0.25
  const [ground, ink] = dark ? [BLACK, WHITE] : [WHITE, BLACK]
  const background = until(parse(theme.background), ground, (c) => (dark ? luminance(c) <= 0.03 : luminance(c) >= 0.72))
  const cards = until(parse(theme.cards), ground, (c) => (dark ? luminance(c) <= 0.03 : luminance(c) >= 0.8))
  const raised = dark ? mix(cards, WHITE, 0.06) : mix(cards, background, 0.5)
  const accent = until(parse(theme.accent), ink, (c) => contrast(c, background) >= 3 && contrast(c, cards) >= 3)
  // Not so strong that red, or a link, would have to fade to be read on it.
  const soft = until(mix(cards, accent, dark ? 0.22 : 0.12), cards, (c) => (dark ? luminance(c) <= 0.05 : luminance(c) >= 0.72))
  const behind = [background, cards, raised, soft]
  const readable = (c: Rgb, least: number) => until(c, ink, (n) => behind.every((b) => contrast(n, b) >= least))
  const text = readable(mix(ink, background, 0.08), 9)
  const line = (alpha: number) => `rgb(${text.join(' ')} / ${alpha})`
  const vars: ThemeVars = {
    '--bg': hex(background),
    '--surface': hex(cards),
    '--raised': hex(raised),
    '--text': hex(text),
    '--text-2': hex(readable(mix(text, cards, 0.25), 6)),
    '--muted': hex(readable(mix(text, cards, 0.5), 4.6)),
    '--line': line(dark ? 0.1 : 0.11),
    '--line-strong': line(dark ? 0.19 : 0.2),
    '--accent': hex(accent),
    '--accent-ink': hex(readable(accent, 4.6)),
    '--accent-soft': hex(soft),
    '--on-accent': contrast(accent, WHITE) >= 4.5 ? '#ffffff' : '#000000',
    '--bar': hex(mix(cards, accent, dark ? 0.6 : 0.42)),
  }
  for (const [name, value] of Object.entries(MEANING[dark ? 'dark' : 'light']) as [`--${string}`, string][]) {
    vars[name] = hex(name === '--teal' || name.startsWith('--series') ? until(parse(value), ink, (c) => contrast(c, cards) >= 3) : readable(parse(value), 4.6))
  }
  return { dark, vars, moved: { background: hex(background) !== theme.background.toLowerCase(), cards: hex(cards) !== theme.cards.toLowerCase(), accent: hex(accent) !== theme.accent.toLowerCase() } }
}

export const MAX_THEMES = 12
/** The themes in someone's settings; anything that isn't one is left out. */
export const readThemes = (saved: unknown): CustomTheme[] =>
  Array.isArray(saved) ? saved.filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string' && isColour(t.background) && isColour(t.cards) && isColour(t.accent)).slice(0, MAX_THEMES) : []
