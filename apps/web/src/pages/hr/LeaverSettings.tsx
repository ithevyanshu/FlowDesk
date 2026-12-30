import { type FormEvent } from 'react'
import { Link } from '../../nav/Link'
import { api } from '../../api'
import { formatDay } from '../../hr'
import { useLoad } from '../../leave'
import { ErrorLine, useRun } from '../../RecordParts'

/** What happens to accounts and records after someone leaves. */
export function LeaverSettings() {
  const settings = useLoad<{ switchOffLeavers: boolean; retentionMonths: number | null }>('/hr/settings')
  const due = useLoad<{ people: { number: string; name: string; lastWorkingDay: string | null }[] }>('/hr/retention')
  const { busy, error, run } = useRun(() => (settings.reload(), due.reload()))
  if (!settings.data) return null
  return (
    <section className="form hr-setup" aria-labelledby="leavers">
      <h2 id="leavers">When someone has left</h2>
      <form
        className="noteform"
        key={JSON.stringify(settings.data)}
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          void run(() => api('/hr/settings', { method: 'PATCH', body: { switchOffLeavers: form.has('off'), retentionMonths: Number(form.get('months')) || null } }))
        }}
      >
        <label className="check">
          <input type="checkbox" name="off" defaultChecked={settings.data.switchOffLeavers} /> Switch their account off after their last working day
        </label>
        <label>
          Keep their record for this many months
          <input name="months" type="number" min={1} max={600} defaultValue={settings.data.retentionMonths ?? ''} />
          <span className="hint">Ask whoever advises you on employment law. After that they’re listed here, and HR deletes each one. Leave it empty to list nobody.</span>
        </label>
        <div className="row">
          <button type="submit" disabled={busy}>
            Save
          </button>
        </div>
        <ErrorLine>{error}</ErrorLine>
      </form>
      {!!due.data?.people.length && (
        <>
          <h3>Kept long enough</h3>
          <ul className="link-list">
            {due.data.people.map((p) => (
              <li key={p.number}>
                <Link to={`/hr/people/${p.number}`}>{p.name}</Link>
                <span className="link-title muted">Left {formatDay(p.lastWorkingDay)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
