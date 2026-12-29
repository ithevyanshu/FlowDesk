import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api } from '../../api'
import { formatDay, type Employee } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { ErrorLine, useRun } from '../../RecordParts'
import { reviewState, type ReviewRow } from './Reviews'

interface Goal {
  id: string
  title: string
  detail: string
  dueOn: string | null
  progress: number
  state: 'open' | 'done' | 'dropped'
}
const STATE = { open: 'Open', done: 'Done', dropped: 'Dropped' }

/** Goals and past reviews, for the person, those above them and HR. */
export function GoalsPanel({ employee }: { employee: Employee }) {
  const path = `/hr/employees/${employee.number}`
  const { data, reload } = useLoad<Goal[]>(`${path}/goals`)
  const reviews = useLoad<ReviewRow[]>(`${path}/reviews`)
  const [editing, setEditing] = useState<string | null>(null)
  const act = useRun(reload)
  const done = () => (setEditing(null), reload())
  if (!data) return null
  return (
    <details className="leave-card">
      <summary>Goals and reviews</summary>
      {data.length === 0 && <p className="empty">No goals yet.</p>}
      <ul className="corrections">
        {data.map((g) =>
          editing === g.id ? (
            <li key={g.id}>
              <GoalForm goal={g} path={`/hr/goals/${g.id}`} onDone={done} onCancel={() => setEditing(null)} />
            </li>
          ) : (
            <li key={g.id}>
              <strong>{g.title}</strong>
              <span className="meta">
                {g.state === 'open' ? `${g.progress}% done` : STATE[g.state]}
                {g.dueOn && <span className={g.state === 'open' && g.dueOn < todayText() ? 'late' : undefined}>, by {formatDay(g.dueOn)}</span>}
              </span>
              {g.detail && <p className="prewrap muted">{g.detail}</p>}
              <div className="leave-actions">
                <button type="button" className="link" onClick={() => setEditing(g.id)} aria-label={`Change ${g.title}`}>
                  Change
                </button>
                {g.state === 'open' && (
                  <button type="button" className="link" disabled={act.busy} onClick={() => void act.run(() => api(`/hr/goals/${g.id}`, { method: 'PATCH', body: { state: 'done' } }))}>
                    Mark done
                  </button>
                )}
              </div>
            </li>
          ),
        )}
      </ul>
      <ErrorLine>{act.error}</ErrorLine>
      {editing === 'new' ? (
        <GoalForm path={`${path}/goals`} onDone={done} onCancel={() => setEditing(null)} />
      ) : (
        <button type="button" className="secondary" onClick={() => setEditing('new')}>
          Add a goal
        </button>
      )}
      {!!reviews.data?.length && (
        <>
          <h3>Reviews</h3>
          <ul className="link-list">
            {reviews.data.map((r) => (
              <li key={r.id}>
                <Link to={`/people/reviews/${r.id}`}>{r.cycle}</Link>
                <span className="link-title muted">{reviewState(r)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  )
}

function GoalForm({ goal, path, onDone, onCancel }: { goal?: Goal; path: string; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const body = { title: form.get('title'), detail: form.get('detail'), dueOn: form.get('dueOn') || null, ...(goal && { progress: Number(form.get('progress')), state: form.get('state') }) }
        void run(() => api(path, { method: goal ? 'PATCH' : 'POST', body }))
      }}
    >
      <label>
        Goal
        <input name="title" required minLength={2} maxLength={200} defaultValue={goal?.title} autoFocus />
      </label>
      <label>
        How you’ll know it’s reached
        <textarea name="detail" rows={3} maxLength={4000} defaultValue={goal?.detail} />
      </label>
      <div className="leave-fields">
        <label>
          By
          <input name="dueOn" type="date" defaultValue={goal?.dueOn ?? ''} />
        </label>
        {goal && (
          <>
            <label>
              How far, %
              <input name="progress" type="number" min={0} max={100} required defaultValue={goal.progress} />
            </label>
            <label>
              State
              <select name="state" defaultValue={goal.state}>
                {Object.entries(STATE).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      <div className="row">
        <button type="submit" disabled={busy}>
          {goal ? 'Save the goal' : 'Add the goal'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}
