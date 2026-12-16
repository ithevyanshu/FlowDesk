import { useState } from 'react'
import type { ReportSummary } from './api'

const W = 640
const H = 200
const PAD = { top: 12, right: 72, bottom: 28, left: 32 }
const SERIES = [
  { key: 'created', label: 'Opened', className: 'trend-opened' },
  { key: 'resolved', label: 'Resolved', className: 'trend-resolved' },
] as const

/** Readable bucket names: "16 Dec" for a day or week, "Dec 2026" for a month. */
function bucketLabel(start: string, bucket: ReportSummary['bucket']) {
  const [y, m, d] = start.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  return new Intl.DateTimeFormat(undefined, bucket === 'month' ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }).format(date)
}

/** A step that gives about four gridlines, on round numbers. */
function niceMax(max: number) {
  if (max <= 4) return 4
  const step = Math.pow(10, Math.floor(Math.log10(max / 4)))
  const nice = [1, 2, 5, 10].map((n) => n * step).find((s) => s * 4 >= max)!
  return nice * 4
}

/**
 * Tickets opened and resolved per day, week or month: two lines on one count axis.
 * Hovering (or focusing and using the arrow keys) shows both values for a bucket.
 */
export function TrendChart({ summary }: { summary: ReportSummary }) {
  const rows = summary.trend
  const [active, setActive] = useState<number | null>(null)
  const max = niceMax(Math.max(...rows.flatMap((r) => [r.created, r.resolved]), 0))
  const plotW = W - PAD.left - PAD.right
  const plotH = H - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (rows.length === 1 ? plotW / 2 : (i / (rows.length - 1)) * plotW)
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH
  const ticks = [0, 1, 2, 3, 4].map((n) => (max / 4) * n)
  const every = Math.max(1, Math.ceil(rows.length / 6)) // about six date labels
  const unit = { day: 'day', week: 'week', month: 'month' }[summary.bucket]
  const last = rows.length - 1
  // Name each line at its end; nudge the labels apart when the ends are close.
  let ends = SERIES.map((s) => ({ ...s, y: y(rows[last]?.[s.key] ?? 0) }))
  if (Math.abs(ends[0].y - ends[1].y) < 14) {
    const mid = (ends[0].y + ends[1].y) / 2
    const up = ends[0].y <= ends[1].y ? 0 : 1
    ends = ends.map((e, i) => ({ ...e, y: mid + (i === up ? -7 : 7) }))
  }
  const pick = (clientX: number, svg: SVGSVGElement) => {
    const box = svg.getBoundingClientRect()
    const px = ((clientX - box.left) / box.width) * W
    const i = rows.length === 1 ? 0 : Math.round(((px - PAD.left) / plotW) * (rows.length - 1))
    setActive(Math.min(last, Math.max(0, i)))
  }
  const a = active === null ? null : rows[active]

  return (
    <div className="trend">
      <div className="trend-legend" aria-hidden="true">
        {SERIES.map((s) => (
          <span key={s.key} className={s.className}>
            <svg width="20" height="8">
              <line x1="0" y1="4" x2="20" y2="4" />
            </svg>
            {s.label}
          </span>
        ))}
        <span className="muted">per {unit}</span>
      </div>
      <div className="trend-plot">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Tickets opened and resolved per ${unit}. The table below has the figures.`}
          tabIndex={0}
          onMouseMove={(e) => pick(e.clientX, e.currentTarget)}
          onMouseLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') setActive((i) => Math.min(last, (i ?? -1) + 1))
            else if (e.key === 'ArrowLeft') setActive((i) => Math.max(0, (i ?? rows.length) - 1))
            else return
            e.preventDefault()
          }}
        >
          {ticks.map((t) => (
            <g key={t} className="trend-grid">
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
              <text x={PAD.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                {t}
              </text>
            </g>
          ))}
          {rows.map((r, i) =>
            i % every === 0 || i === last ? (
              <text key={r.start} className="trend-axis" x={x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : i === last ? 'end' : 'middle'}>
                {bucketLabel(r.start, summary.bucket)}
              </text>
            ) : null,
          )}
          {a && <line className="trend-cross" x1={x(active!)} x2={x(active!)} y1={PAD.top} y2={PAD.top + plotH} />}
          {SERIES.map((s) => (
            <polyline key={s.key} className={`trend-line ${s.className}`} points={rows.map((r, i) => `${x(i)},${y(r[s.key])}`).join(' ')} />
          ))}
          {a &&
            SERIES.map((s) => <circle key={s.key} className={`trend-dot ${s.className}`} cx={x(active!)} cy={y(a[s.key])} r={4} />)}
          {ends.map((e) => (
            <text key={e.key} className="trend-end" x={W - PAD.right + 8} y={e.y} dy="0.32em">
              {e.label} {rows[last]?.[e.key]}
            </text>
          ))}
        </svg>
        {a && (
          <div
            className="trend-tip"
            role="status"
            style={{ left: `${(x(active!) / W) * 100}%`, transform: `translateX(${active! > rows.length / 2 ? 'calc(-100% - 12px)' : '12px'})` }}
          >
            <strong>{bucketLabel(a.start, summary.bucket)}</strong>
            <span>Opened {a.created}</span>
            <span>Resolved {a.resolved}</span>
          </div>
        )}
      </div>
      <table className="sr-only">
        <caption>Tickets opened and resolved per {unit}</caption>
        <thead>
          <tr>
            <th scope="col">{summary.bucket === 'month' ? 'Month' : summary.bucket === 'week' ? 'Week of' : 'Day'}</th>
            <th scope="col">Opened</th>
            <th scope="col">Resolved</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.start}>
              <th scope="row">{bucketLabel(r.start, summary.bucket)}</th>
              <td>{r.created}</td>
              <td>{r.resolved}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
