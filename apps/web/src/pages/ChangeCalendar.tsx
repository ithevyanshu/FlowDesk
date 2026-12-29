import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react'
import { api, can, type User } from '../api'
import { changeLinks, ChangeState, CHANGE_TYPE_LABEL, type Blackout, type CalendarChange } from '../changes'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading } from '../RecordParts'

type View = 'week' | 'month'
const DAY = 86_400_000

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
/** Weeks start on Monday. */
const weekStart = (d: Date) => addDays(midnight(d), -((d.getDay() + 6) % 7))
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const parse = (text: string | null) => (text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00`) : midnight(new Date()))

const month = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const dayMonth = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })

/** Planned changes by week or month, with blackouts and the changes that clash. */
export default function ChangeCalendar({ me }: { me: User }) {
  const [params, setParams] = useSearchParams()
  const view: View = params.get('view') === 'week' ? 'week' : 'month'
  const at = parse(params.get('date'))
  const first = view === 'week' ? weekStart(at) : weekStart(new Date(at.getFullYear(), at.getMonth(), 1))
  const monthEnd = new Date(at.getFullYear(), at.getMonth() + 1, 1)
  const count = view === 'week' ? 7 : Math.ceil(Math.round((monthEnd.getTime() - first.getTime()) / DAY) / 7) * 7
  const days = Array.from({ length: count }, (_, i) => addDays(first, i))
  const from = first.toISOString()
  const to = addDays(first, count).toISOString()

  const [loaded, setLoaded] = useState<{ from: string; to: string; changes: CalendarChange[]; blackouts: Blackout[] } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    api<{ changes: CalendarChange[]; blackouts: Blackout[] }>(`/changes/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      .then((d) => current && (setError(''), setLoaded({ from, to, ...d })))
      .catch(() => current && setError('Could not load the calendar. Try again.'))
    return () => {
      current = false
    }
  }, [from, to])
  const data = loaded?.from === from && loaded.to === to ? loaded : null
  const clashing = data?.changes.filter((c) => c.conflicts.length) ?? []

  const go = (date: Date, next: View = view) => setParams({ view: next, date: key(date) })
  const step = (n: number) => go(view === 'week' ? addDays(at, 7 * n) : new Date(at.getFullYear(), at.getMonth() + n, 1))
  const today = key(new Date())
  const label = view === 'week' ? `${dayMonth.format(first)} to ${dayMonth.format(addDays(first, 6))} ${addDays(first, 6).getFullYear()}` : month.format(at)

  return (
    <section>
      <RecordHeader
        title="Change calendar"
        related={changeLinks(me).filter((l) => l.to !== '/changes/calendar')}
        actions={
          can(me, 'changes', 'create') && (
            <Link className="button" to="/changes/new">
              New change
            </Link>
          )
        }
      />
      <div className="cal-bar">
        <button type="button" className="secondary icon" aria-label={view === 'week' ? 'Previous week' : 'Previous month'} onClick={() => step(-1)}>
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <button type="button" className="secondary icon" aria-label={view === 'week' ? 'Next week' : 'Next month'} onClick={() => step(1)}>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
        <h2 aria-live="polite">{label}</h2>
        <button type="button" className="secondary" onClick={() => go(new Date())}>
          Today
        </button>
        <div className="tabs" role="tablist">
          {(['week', 'month'] as View[]).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'tab active' : 'tab'} onClick={() => go(at, v)}>
              {v === 'week' ? 'Week' : 'Month'}
            </button>
          ))}
        </div>
      </div>
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {clashing.length > 0 && (
        <div className="callout" role="status">
          <strong>Changes to the same service overlap</strong>
          <ul className="conflicts">
            {clashing.map((c) => (
              <li key={c.id}>
                <Link to={`/changes/${c.number}`}>{c.number}</Link> {c.title} clashes with {c.conflicts.map((o) => `${o.number} (${o.services.join(', ')})`).join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}
      <ol className={`cal cal-${view}`} aria-busy={!data && !error}>
        {days.map((day) => {
          const start = day.getTime()
          const end = addDays(day, 1).getTime()
          const during = (a: string, b: string) => new Date(a).getTime() < end && new Date(b).getTime() > start
          const changes = data?.changes.filter((c) => during(c.plannedStart, c.plannedEnd)) ?? []
          const blackouts = data?.blackouts.filter((b) => during(b.startsAt, b.endsAt)) ?? []
          const outside = view === 'month' && day.getMonth() !== at.getMonth()
          const busy = changes.length > 0 || blackouts.length > 0
          return (
            <li key={key(day)} className={['cal-day', outside && 'outside', blackouts.length && 'blackout', key(day) === today && 'today', !busy && 'free'].filter(Boolean).join(' ')}>
              <div className="cal-date">
                <span className="cal-weekday">{weekday.format(day)}</span> <time dateTime={key(day)}>{day.getDate() === 1 ? dayMonth.format(day) : day.getDate()}</time>
              </div>
              {blackouts.map((b) => (
                <p key={b.id} className="cal-blackout" title={b.reason || undefined}>
                  Blackout: {b.name}
                </p>
              ))}
              {changes.map((c) => {
                const startsToday = new Date(c.plannedStart).getTime() >= start
                const endsToday = new Date(c.plannedEnd).getTime() <= end
                const when = startsToday ? time.format(new Date(c.plannedStart)) : endsToday ? `until ${time.format(new Date(c.plannedEnd))}` : 'all day'
                return (
                  <Link key={c.id} className={`cal-change ${c.type}${c.status === 'closed' ? ' done' : ''}`} to={`/changes/${c.number}`} title={`${c.number} ${c.title}`}>
                    <span className="cal-when">
                      {when}
                      {c.conflicts.length > 0 && <TriangleAlert size={13} aria-label="Clashes with another change" />}
                    </span>
                    <span className="cal-title">{c.title}</span>
                    {view === 'week' && (
                      <>
                        <span className="muted">
                          {c.number}, {CHANGE_TYPE_LABEL[c.type].toLowerCase()}
                        </span>
                        <ChangeState status={c.status} />
                        {c.services.length > 0 && <span className="muted">{c.services.join(', ')}</span>}
                      </>
                    )}
                  </Link>
                )
              })}
            </li>
          )
        })}
      </ol>
      {data && data.changes.length === 0 && <p className="empty">No changes are planned in this {view}.</p>}
    </section>
  )
}
