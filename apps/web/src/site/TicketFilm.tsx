import { useEffect, useRef, type ReactNode } from 'react'
import { STEPS } from './steps'

/**
 * The homepage's opening: scrolling follows one ticket along a line while the clock runs. At the end
 * the camera pulls back and the line it travelled is the F in the logo, the ticket its teal dot.
 *
 * Everything is drawn in the logo's own 32 by 32 units (Logo.tsx), and only the camera moves.
 */

// The logo: up the stem, right along the arm, and the dot past its end.
const STEM_X = 10.5
const STEM_Y = 25
const ARM_Y = 16.5
const DOT_X = 21.8
const UP = STEM_Y - ARM_Y
const ALL = UP + DOT_X - STEM_X

/** When each part is on screen, as shares of the scroll. */
const SHOWN: [from: number, to: number][] = [
  [-1, 0.07],
  [0.14, 0.26],
  [0.35, 0.46],
  [0.56, 0.68],
  [0.78, 0.87],
  [0.95, 2],
]
const FADE = 0.025

/** Other tickets on their way: where each line starts, turns and ends. */
const OTHERS = [
  [2, 18.9, 14, 11], [5.2, 14, 9, 8], [13.2, 21.8, 24, 23], [15.4, 19.2, 30, 27], [17.1, 12.4, 26, 21],
  [19.8, 22.9, 31, 25], [23.5, 14.9, 34, 30], [26, 19.9, 36, 28], [-1.5, 17.6, 6, 3], [7.8, 11.2, 15, 12],
]

const clamp = (n: number) => Math.min(1, Math.max(0, n))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
/** 0 before `from`, 1 after `to`, easing in and out between. */
const move = (p: number, from: number, to: number) => {
  const t = clamp((p - from) / (to - from))
  return t * t * (3 - 2 * t)
}

export function TicketFilm({ intro, actions }: { intro: ReactNode; actions: ReactNode }) {
  const film = useRef<HTMLElement>(null)

  useEffect(() => {
    const root = film.current!
    const stage = root.querySelector<HTMLElement>('.film-stage')!
    const part = <T extends Element>(name: string) => stage.querySelector<T>(`[data-part='${name}']`)!
    const views = [...stage.querySelectorAll('svg')]
    const [others, ahead, stem, arm, hook, tile, dot] = ['others', 'ahead', 'stem', 'arm', 'hook', 'tile', 'dot'].map((n) => part<SVGElement>(n))
    const clock = part<HTMLElement>('clock')
    const tag = part<HTMLElement>('tag')
    const panels = [...stage.querySelectorAll<HTMLElement>('.film-panel')]
    const set = (el: Element, values: Record<string, number>) => {
      for (const [k, v] of Object.entries(values)) el.setAttribute(k, v.toFixed(4))
    }

    const draw = (p: number) => {
      const { clientWidth: w, clientHeight: h } = stage
      const narrow = w <= 860
      const gone = move(p, 0.27, 0.36) * (UP / 2) + move(p, 0.46, 0.57) * (UP / 2) + move(p, 0.68, 0.79) * (ALL - UP)
      const out = move(p, 0.87, 0.96)
      const x = STEM_X + Math.max(0, gone - UP)
      const y = STEM_Y - Math.min(gone, UP)

      // The camera keeps the ticket at one point of the screen (--film-x, --film-y), then backs off to the logo.
      const near = mix(narrow ? 11 : 9, narrow ? 7 : 5, move(p, 0.05, 0.15))
      const far = Math.max(narrow ? 84 : 58, ((narrow ? 44 : 84) * h) / w)
      const tall = near * (far / near) ** out
      const wide = (tall * w) / h
      const left = mix(x, 16, out) - wide * (narrow ? mix(0.87, 0.5, out) : 0.74)
      const top = mix(y, 16, out) - tall * (narrow ? 0.24 : mix(0.28, 0.5, out))
      for (const v of views) v.setAttribute('viewBox', `${left} ${top} ${wide} ${tall}`)

      const px = tall / h
      const line = mix(5 * px, 3.6, out)
      set(stem, { y2: y, 'stroke-width': line })
      set(arm, { x2: mix(x, 15, out), 'stroke-width': line, opacity: gone > UP ? 1 : 0 })
      set(hook, { 'stroke-width': line, 'stroke-dashoffset': 1 - move(p, 0.88, 0.95), opacity: out > 0 ? 1 : 0 })
      set(ahead, { 'stroke-width': 3 * px, opacity: 0.22 * (1 - clamp(out * 3)) })
      // Further away, so they pass more slowly.
      set(others, { 'stroke-width': 2 * px, opacity: 0.16 * (1 - clamp(out * 3)) })
      others.setAttribute('transform', `translate(${(x - STEM_X) * 0.4} ${(y - STEM_Y) * 0.4})`)
      set(tile, { opacity: move(p, 0.885, 0.94) })
      const done = move(p, 0.775, 0.79)
      set(dot, { cx: x, cy: y, r: mix(13 * px, 2.8, out), 'stroke-width': 5 * px * (1 - done) })
      dot.classList.toggle('done', done > 0.5)

      const minutes = Math.round(12 + 19 * move(p, 0.46, 0.57) + 15 * move(p, 0.68, 0.79))
      clock.textContent = `09:${minutes}`
      clock.style.opacity = String(1 - out)
      tag.style.opacity = String(1 - clamp(out * 4))
      panels.forEach((panel, i) => {
        const [from, to] = SHOWN[i]
        const seen = Math.min(clamp((p - from) / FADE + 1), clamp((to - p) / FADE + 1))
        panel.style.opacity = String(seen)
        panel.style.transform = `translateY(${((1 - seen) * (p < from ? 24 : -24)).toFixed(1)}px)`
        // Hidden panels' buttons can't be reached.
        panel.classList.toggle('on', seen > 0.5)
        panel.style.visibility = seen > 0 || !panel.querySelector('a') ? 'visible' : 'hidden'
      })
    }

    let at = -1
    let frame = 0
    const goal = () => {
      const r = root.getBoundingClientRect()
      return clamp((65 - r.top) / (r.height - stage.clientHeight))
    }
    const tick = () => {
      const to = goal()
      at = at < 0 || Math.abs(to - at) < 0.0004 ? to : at + (to - at) * 0.2
      draw(at)
      frame = at === to ? 0 : requestAnimationFrame(tick)
    }
    const wake = () => {
      frame ||= requestAnimationFrame(tick)
    }
    tick()
    const size = new ResizeObserver(wake)
    size.observe(stage)
    window.addEventListener('scroll', wake, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      size.disconnect()
      window.removeEventListener('scroll', wake)
    }
  }, [])

  return (
    <section className="film" ref={film} aria-label="One ticket, from reported to resolved">
      <div className="film-stage">
        <span className="film-clock" data-part="clock" aria-hidden="true">
          09:12
        </span>
        <svg className="film-others" aria-hidden="true" focusable="false" fill="none" strokeLinejoin="round">
          <g data-part="others" stroke="#e6edf5">
            {OTHERS.map(([x, y, end, seen]) => (
              <g key={x}>
                <path d={`M${x} 44V${y}H${end}`} />
                <circle cx={seen} cy={y} r={0.09} fill="#0b1522" />
              </g>
            ))}
          </g>
        </svg>
        <svg aria-hidden="true" focusable="false" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <rect data-part="tile" width="32" height="32" rx="8" fill="#1f5fbf" opacity="0" />
          <path data-part="ahead" d={`M${STEM_X} ${STEM_Y}V${ARM_Y}H${DOT_X}`} stroke="#e6edf5" />
          <path data-part="hook" d="M10.5 18V13.5a5.5 5.5 0 0 1 5.5-5.5h7" stroke="#fff" pathLength={1} strokeDasharray={1} opacity="0" />
          <line data-part="stem" x1={STEM_X} y1={STEM_Y} x2={STEM_X} y2={STEM_Y} stroke="#fff" />
          <line data-part="arm" x1={STEM_X} y1={ARM_Y} x2={STEM_X} y2={ARM_Y} stroke="#fff" />
          <circle data-part="dot" className="film-dot" cx={STEM_X} cy={STEM_Y} stroke="#fff" />
        </svg>
        <p className="film-tag" data-part="tag">
          Can’t sign in to the HR portal
          <span>INC0001011</span>
        </p>
        <div className="film-copy">
          <div className="film-panel intro">
            <div className="site-wrap">{intro}</div>
          </div>
          {STEPS.map((s) => (
            <div className="film-panel step" key={s.state}>
              <div className="site-wrap">
                <div className="film-step">
                  <h2>{s.state}</h2>
                  <p>{s.what}</p>
                  <div className="site-shows">{s.shows}</div>
                </div>
              </div>
            </div>
          ))}
          <div className="film-panel">
            <div className="site-wrap">
              <div className="film-step">
                <h2>That’s the F in FlowDesk</h2>
                <p>A line for the work, a dot for done.</p>
                {actions}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
