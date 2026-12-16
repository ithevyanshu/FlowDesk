import { useEffect, useRef } from 'react'

/**
 * The sign-in scene: requests drift in from the left along curving streams and settle
 * into the desk, the resolved dot of the FlowDesk mark. The pointer parts the streams.
 * Drawn on a canvas; with reduced motion it is one still frame.
 */

type Stream = { y0: number; bend: number }
type Ticket = { stream: number; t: number; speed: number; urgent: boolean }

const STREAMS = 30
const TICKETS = 150
const SAMPLES = 44
const PART_RADIUS = 130
const PART_STRENGTH = 46

const INK = '#0b1522'
const LINE = 'rgba(142, 182, 255, 0.11)'
const TICKET = 'rgba(214, 228, 255, 0.78)'
const URGENT = '#f2b56b'
const RESOLVED = '#5fd6c4'

function random(seed: number) {
  // Small deterministic generator: the scene looks the same on every load.
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

export default function SignInScene() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const rand = random(7)

    const streams: Stream[] = Array.from({ length: STREAMS }, (_, i) => ({
      y0: (i + 0.5) / STREAMS + (rand() - 0.5) * 0.03,
      bend: (rand() - 0.5) * 0.5,
    }))
    const tickets: Ticket[] = Array.from({ length: TICKETS }, () => {
      const urgent = rand() < 0.07
      return { stream: Math.floor(rand() * STREAMS), t: rand(), speed: (urgent ? 0.11 : 0.045) + rand() * 0.04, urgent }
    })

    const narrow = window.matchMedia('(max-width: 820px)')
    let wide = true
    let w = 0
    let h = 0
    let target = { x: 0, y: 0 }
    const pointer = { x: 0, y: 0, sx: 0, sy: 0, inside: false, k: 0 }
    let glow = 0
    let frame = 0
    let last = performance.now()

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = canvas.getBoundingClientRect()
      w = rect.width
      h = rect.height
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0)
      // Wide: the streams run into the sign-in panel on the right. Narrow: down into it.
      wide = !narrow.matches
      target = wide ? { x: w - 2, y: h * 0.46 } : { x: w * 0.5, y: h - 2 }
      if (still) draw()
    }

    /** A point on a stream, t from 0 (off-screen start) to 1 (the desk). */
    function at(s: Stream, t: number) {
      const p0 = wide ? { x: -40, y: s.y0 * h } : { x: s.y0 * w, y: -40 }
      const p1 = wide ? { x: w * 0.42, y: (s.y0 + s.bend) * h } : { x: (s.y0 + s.bend) * w, y: h * 0.4 }
      const p2 = wide
        ? { x: w * 0.74, y: target.y + (s.y0 * h - target.y) * 0.18 }
        : { x: target.x + (s.y0 * w - target.x) * 0.18, y: h * 0.74 }
      const u = 1 - t
      let x = u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * target.x
      let y = u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * target.y
      // Part the streams around the pointer, less so as they near the desk.
      const dx = x - pointer.sx
      const dy = y - pointer.sy
      const d2 = dx * dx + dy * dy
      if (d2 < PART_RADIUS * PART_RADIUS * 4) {
        const d = Math.sqrt(d2) || 1
        const push = pointer.k * PART_STRENGTH * Math.exp(-d2 / (PART_RADIUS * PART_RADIUS)) * (1 - t * t)
        x += (dx / d) * push
        y += (dy / d) * push
      }
      return { x, y }
    }

    function draw() {
      ctx!.fillStyle = INK
      ctx!.fillRect(0, 0, w, h)

      ctx!.lineWidth = 1
      ctx!.strokeStyle = LINE
      for (const s of streams) {
        ctx!.beginPath()
        for (let i = 0; i <= SAMPLES; i++) {
          const p = at(s, i / SAMPLES)
          if (i === 0) ctx!.moveTo(p.x, p.y)
          else ctx!.lineTo(p.x, p.y)
        }
        ctx!.stroke()
      }

      ctx!.lineCap = 'round'
      for (const k of tickets) {
        const s = streams[k.stream]
        const a = at(s, k.t)
        const b = at(s, Math.min(1, k.t + 0.006))
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
        const size = k.urgent ? 7 : 5
        // Fade in from the edge and out as they settle.
        const alpha = Math.min(1, k.t * 6) * Math.min(1, (1 - k.t) * 10)
        ctx!.globalAlpha = alpha
        ctx!.strokeStyle = k.urgent ? URGENT : TICKET
        ctx!.lineWidth = k.urgent ? 2.5 : 2
        ctx!.beginPath()
        ctx!.moveTo(a.x, a.y)
        ctx!.lineTo(a.x + ((b.x - a.x) / len) * size, a.y + ((b.y - a.y) / len) * size)
        ctx!.stroke()
      }
      ctx!.globalAlpha = 1

      // The desk: the resolved dot, brightening a little as each request arrives.
      const r = 7 + glow * 3
      const halo = ctx!.createRadialGradient(target.x, target.y, 0, target.x, target.y, 60 + glow * 30)
      halo.addColorStop(0, `rgba(95, 214, 196, ${0.22 + glow * 0.2})`)
      halo.addColorStop(1, 'rgba(95, 214, 196, 0)')
      ctx!.fillStyle = halo
      ctx!.beginPath()
      ctx!.arc(target.x, target.y, 90, 0, Math.PI * 2)
      ctx!.fill()
      ctx!.fillStyle = RESOLVED
      ctx!.beginPath()
      ctx!.arc(target.x, target.y, r, 0, Math.PI * 2)
      ctx!.fill()
    }

    function tick(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      // Ease the pointer so the streams move like water, not like a cursor.
      pointer.sx += (pointer.x - pointer.sx) * Math.min(1, dt * 6)
      pointer.sy += (pointer.y - pointer.sy) * Math.min(1, dt * 6)
      pointer.k += ((pointer.inside ? 1 : 0) - pointer.k) * Math.min(1, dt * 4)
      glow = Math.max(0, glow - dt * 1.6)
      for (const k of tickets) {
        // Slower as they approach the desk, like a queue.
        k.t += k.speed * dt * (1.15 - k.t * 0.5)
        if (k.t >= 1) {
          k.t = 0
          k.stream = Math.floor(Math.random() * STREAMS)
          glow = Math.min(1, glow + 0.25)
        }
      }
      draw()
      frame = requestAnimationFrame(tick)
    }

    function move(e: PointerEvent) {
      const rect = canvas.getBoundingClientRect()
      pointer.x = e.clientX - rect.left
      pointer.y = e.clientY - rect.top
      const inside = pointer.x >= 0 && pointer.y >= 0 && pointer.x <= rect.width && pointer.y <= rect.height
      if (inside && pointer.k < 0.02) {
        // Arriving: start from here rather than gliding in from the last exit.
        pointer.sx = pointer.x
        pointer.sy = pointer.y
      }
      pointer.inside = inside
    }
    function leave() {
      pointer.inside = false
    }

    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()
    if (!still) {
      window.addEventListener('pointermove', move)
      canvas.addEventListener('pointerleave', leave)
      frame = requestAnimationFrame((now) => {
        last = now
        tick(now)
      })
    }
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerleave', leave)
    }
  }, [])

  return <canvas ref={canvasRef} className="scene-canvas" aria-hidden="true" />
}
