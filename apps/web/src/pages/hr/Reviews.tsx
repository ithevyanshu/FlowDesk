import { useContext, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { PortalContext } from '../../nav/addresses'
import { Link } from '../../nav/Link'
import { api, formatDate } from '../../api'
import { formatDay, useHrMe, useHrHome } from '../../hr'
import { useLoad } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'

export interface ReviewRow {
  id: string
  cycle: string
  selfDue: string
  managerDue: string
  closed: boolean
  selfDone: boolean
  managerDone: boolean
  read: boolean
  employee: { number: string; name: string }
}
export const reviewState = (r: ReviewRow) => (r.managerDone ? (r.read ? 'Finished and read' : 'Finished') : r.closed ? 'Closed, not finished' : r.selfDone ? `With the manager, due ${formatDay(r.managerDue)}` : `Their own part is due ${formatDay(r.selfDue)}`)

/** Someone's own reviews, and those of the people who report to them. */
export default function Reviews() {
  const home = useHrHome()
  const me = useHrMe()
  const { data, error } = useLoad<{ mine: ReviewRow[]; team: ReviewRow[] }>('/hr/reviews/mine')
  const list = (rows: ReviewRow[], named: boolean) => (
    <ul className="link-list">
      {rows.map((r) => (
        <li key={r.id}>
          <Link to={`/hr/reviews/${r.id}`}>{named ? `${r.employee.name}, ${r.cycle}` : r.cycle}</Link>
          <span className="link-title muted">{!named && !r.selfDone && !r.managerDone && !r.closed ? `Your part is due ${formatDay(r.selfDue)}` : reviewState(r)}</span>
        </li>
      ))}
    </ul>
  )
  return (
    <section className="narrow-wide">
      <RecordHeader back={home} title="Reviews" related={[{ to: '/hr/me', label: 'My goals' }, ...(me?.hr ? [{ to: '/hr/reviews/rounds', label: 'Review rounds' }] : [])]} />
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data && (
        <>
          <h2>Mine</h2>
          {data.mine.length ? list(data.mine, false) : <p className="empty">None yet. HR starts a round of reviews for everyone.</p>}
          {data.team.length > 0 && (
            <>
              <h2>People who report to me</h2>
              {list(data.team, true)}
            </>
          )}
        </>
      )}
    </section>
  )
}

interface Review {
  id: string
  cycle: { name: string; fromDay: string; toDay: string; selfDue: string; managerDue: string; closed: boolean; selfQuestions: string[]; managerQuestions: string[]; ratings: string[] }
  employee: { number: string; name: string }
  self: { answers: string[] } | null
  selfDoneAt: string | null
  manager: { answers: string[]; rating?: string | null } | null
  managerDoneAt: string | null
  managerName: string | null
  reply: string | null
  readAt: string | null
  may: { writeSelf: boolean; writeManager: boolean; reply: boolean }
}

export function ReviewPage() {
  const inHr = useContext(PortalContext) === 'hr'
  const { id } = useParams()
  const { data: r, error, reload } = useLoad<Review>(`/hr/reviews/${id}`)
  if (error) return <p className="empty">{error}</p>
  if (!r) return <Loading />
  return (
    <section className="narrow-wide">
      <RecordHeader
        back={inHr ? { to: '/hr/reviews/rounds', label: 'Review rounds' } : { to: '/hr/reviews', label: 'Reviews' }}
        title={`${r.employee.name}, ${r.cycle.name}`}
        meta={`About ${formatDay(r.cycle.fromDay)} to ${formatDay(r.cycle.toDay)}${r.cycle.closed ? '. This round is closed' : ''}`}
        related={[{ to: `/hr/people/${r.employee.number}`, label: 'Goals' }]}
      />
      <h2>{r.may.writeSelf ? 'Your part' : `What ${r.employee.name} wrote`}</h2>
      {r.may.writeSelf ? (
        <Write key="self" path={`/hr/reviews/${r.id}/self`} questions={r.cycle.selfQuestions} written={r.self} due={r.cycle.selfDue} about="Your manager and HR read it once you finish it, and not before." onDone={reload} />
      ) : r.self && r.selfDoneAt ? (
        <Answers questions={r.cycle.selfQuestions} answers={r.self.answers} />
      ) : (
        <p className="empty">{r.cycle.closed || r.managerDoneAt ? 'Nothing.' : `Not finished yet. It’s due ${formatDay(r.cycle.selfDue)}.`}</p>
      )}
      <h2>{r.may.writeManager ? 'Your part, as their manager' : `The manager’s part${r.managerName ? `, by ${r.managerName}` : ''}`}</h2>
      {r.may.writeManager ? (
        <Write key="manager" path={`/hr/reviews/${r.id}/manager`} questions={r.cycle.managerQuestions} ratings={r.cycle.ratings} written={r.manager} due={r.cycle.managerDue} about={`${r.employee.name} reads it once you finish it, so talk it over with them first.`} onDone={reload} />
      ) : r.manager && r.managerDoneAt ? (
        <>
          {r.manager.rating && (
            <p>
              Rating: <strong>{r.manager.rating}</strong>
            </p>
          )}
          <Answers questions={r.cycle.managerQuestions} answers={r.manager.answers} />
        </>
      ) : (
        <p className="empty">{r.cycle.closed ? 'Nothing.' : `Not finished yet. It’s due ${formatDay(r.cycle.managerDue)}.`}</p>
      )}
      {r.may.reply && <Reply id={r.id} onDone={reload} />}
      {r.readAt && (
        <>
          <h2>Their answer</h2>
          <p className="prewrap">{r.reply || 'None.'}</p>
          <p className="muted small">Read on {formatDate(r.readAt)}</p>
        </>
      )}
    </section>
  )
}

function Answers({ questions, answers }: { questions: string[]; answers: string[] }) {
  return (
    <dl className="answers">
      {questions.map((q, i) => (
        <div key={i}>
          <dt>{q}</dt>
          <dd className="prewrap">{answers[i]}</dd>
        </div>
      ))}
    </dl>
  )
}

function Write({ path, questions, ratings = [], written, due, about, onDone }: { path: string; questions: string[]; ratings?: string[]; written: Review['manager']; due: string; about: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useRun(() => {})
  return (
    <form
      className="noteform"
      onChange={() => setSaved(false)}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const done = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'done'
        const form = new FormData(e.currentTarget)
        if (done && !window.confirm('Finish it? You can’t change it after that.')) return
        const body = { answers: questions.map((_, i) => String(form.get(`a${i}`) ?? '')), done, ...(path.endsWith('/manager') && { rating: form.get('rating') || null }) }
        void run(() => api(path, { method: 'PUT', body })).then((ok) => ok && (done ? onDone() : setSaved(true)))
      }}
    >
      <p className="muted small">
        Due {formatDay(due)}. {about}
      </p>
      {questions.map((q, i) => (
        <label key={i}>
          {q}
          <textarea name={`a${i}`} rows={4} maxLength={5000} defaultValue={written?.answers[i]} />
        </label>
      ))}
      {ratings.length > 0 && (
        <label>
          Rating
          <select name="rating" defaultValue={written?.rating ?? ''}>
            <option value="">Choose one</option>
            {ratings.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
      )}
      <div className="row">
        <button type="submit" value="done" disabled={busy}>
          Finish
        </button>
        <button type="submit" value="draft" className="secondary" disabled={busy}>
          Save as a draft
        </button>
        {saved && (
          <span role="status" className="muted">
            Saved
          </span>
        )}
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

function Reply({ id, onDone }: { id: string; onDone: () => void }) {
  const { busy, error, run } = useRun(onDone)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        void run(() => api(`/hr/reviews/${id}/read`, { body: { reply: new FormData(e.currentTarget).get('reply') } }))
      }}
    >
      <label>
        Anything you want to answer
        <textarea name="reply" rows={3} maxLength={3000} />
        <span className="hint">You can leave it empty. Sending it says you’ve read the review, not that you agree. Your manager and HR read it.</span>
      </label>
      <div className="row">
        <button type="submit" disabled={busy}>
          I’ve read it
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}
