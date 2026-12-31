import { useContext, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { PortalContext } from '../../nav/addresses'
import { Link } from '../../nav/Link'
import { api } from '../../api'
import { formatDay } from '../../hr'
import { useLoad } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'
import { reviewState, type ReviewRow } from './Reviews'

interface Round {
  id: string
  name: string
  fromDay: string
  toDay: string
  selfDue: string
  managerDue: string
  selfQuestions: string[]
  managerQuestions: string[]
  ratings: string[]
  closedAt: string | null
  people: number
  selfDone: number
  managerDone: number
}
const SELF = ['What went well?', 'What was hard, or didn’t happen?', 'What do you want to do or learn next?']
const MANAGER = ['What did they do well?', 'What should they do differently?', 'What will you both do next?']
const RATINGS = ['Below what’s expected', 'Meets what’s expected', 'Above what’s expected']

/** Rounds of reviews, newest first. HR only. */
export default function ReviewRounds() {
  const inHr = useContext(PortalContext) === 'hr'
  const { data, error, reload } = useLoad<Round[]>('/hr/reviews/cycles')
  const [adding, setAdding] = useState(false)
  return (
    <section className="narrow-wide">
      <RecordHeader back={inHr ? { to: '/hr', label: 'HR home' } : { to: '/hr/reviews', label: 'Reviews' }} title="Review rounds" />
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data?.length === 0 && !adding && <p className="empty">No rounds yet. Check each person’s manager first: that’s who writes their review.</p>}
      <ul className="link-list">
        {data?.map((r) => (
          <li key={r.id}>
            <Link to={`/hr/reviews/rounds/${r.id}`}>{r.name}</Link>
            <span className="link-title muted">
              {r.closedAt ? 'Closed. ' : ''}
              {r.selfDone} of {r.people} wrote their part, {r.managerDone} finished by the manager
            </span>
          </li>
        ))}
      </ul>
      {adding ? (
        <NewRound last={data?.[0]} onDone={() => (setAdding(false), reload())} onCancel={() => setAdding(false)} />
      ) : (
        <button type="button" onClick={() => setAdding(true)}>
          Start a round
        </button>
      )}
    </section>
  )
}

function NewRound({ last, onDone, onCancel }: { last?: Round; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone)
  const lines = (text: FormDataEntryValue | null) =>
    String(text ?? '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const days = Object.fromEntries(['name', 'fromDay', 'toDay', 'selfDue', 'managerDue'].map((k) => [k, form.get(k)]))
        void run(() => api('/hr/reviews/cycles', { body: { ...days, selfQuestions: lines(form.get('selfQuestions')), managerQuestions: lines(form.get('managerQuestions')), ratings: lines(form.get('ratings')) } }))
      }}
    >
      <label>
        Name
        <input name="name" required minLength={2} maxLength={100} placeholder="Such as Second half of 2026" autoFocus />
      </label>
      <div className="leave-fields">
        {(
          [
            ['fromDay', 'About work from'],
            ['toDay', 'To'],
            ['selfDue', 'People write theirs by'],
            ['managerDue', 'Managers finish by'],
          ] as const
        ).map(([name, label]) => (
          <label key={name}>
            {label}
            <input name={name} type="date" required />
          </label>
        ))}
      </div>
      <label>
        Questions for each person
        <textarea name="selfQuestions" rows={4} required defaultValue={(last?.selfQuestions ?? SELF).join('\n')} />
        <span className="hint">One on each line.</span>
      </label>
      <label>
        Questions for their manager
        <textarea name="managerQuestions" rows={4} required defaultValue={(last?.managerQuestions ?? MANAGER).join('\n')} />
      </label>
      <label>
        Ratings, lowest first
        <textarea name="ratings" rows={4} defaultValue={(last?.ratings ?? RATINGS).join('\n')} />
        <span className="hint">Leave it empty for reviews without a rating.</span>
      </label>
      <div className="row">
        <button type="submit" disabled={busy}>
          Start it and email everyone
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

/** How far each person is. */
export function ReviewRound() {
  const { id } = useParams()
  const path = `/hr/reviews/cycles/${id}`
  const { data, error, reload } = useLoad<Omit<Round, 'people'> & { reviews: ReviewRow[] }>(path)
  const { busy, error: failed, run } = useRun(reload)
  if (error) return <p className="empty">{error}</p>
  if (!data) return <Loading />
  return (
    <section className="narrow-wide">
      <RecordHeader
        back={{ to: '/hr/reviews/rounds', label: 'Review rounds' }}
        title={data.name}
        meta={`People by ${formatDay(data.selfDue)}, managers by ${formatDay(data.managerDue)}`}
        actions={
          !data.closedAt && (
            <button type="button" className="secondary" disabled={busy} onClick={() => window.confirm('Close this round? Nothing more can be written in it.') && void run(() => api(`${path}/close`, { body: {} }))}>
              Close the round
            </button>
          )
        }
      />
      <ErrorLine>{failed}</ErrorLine>
      <ul className="link-list">
        {data.reviews.map((r) => (
          <li key={r.id}>
            <Link to={`/hr/reviews/${r.id}`}>{r.employee.name}</Link>
            <span className="link-title muted">{reviewState({ ...r, selfDue: data.selfDue, managerDue: data.managerDue, closed: !!data.closedAt })}</span>
          </li>
        ))}
      </ul>
      <p className="muted small">Opening someone’s review is in their history.</p>
    </section>
  )
}
