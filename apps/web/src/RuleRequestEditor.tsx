import { Link } from 'react-router'
import type { RuleActions, RuleOptions } from './notificationRules'
import type { RestChoice } from './restRequests'

/** The REST request a rule sends about the record, and what goes in its words. */
export function RuleRequestEditor({ about, request, choices, onChange }: { about: RuleOptions['tables'][number]; request: RuleActions['request']; choices: RestChoice[]; onChange: (request: RuleActions['request']) => void }) {
  const chosen = choices.find((c) => c.id === request?.methodId)
  const pick = (id: string) => {
    const next = choices.find((c) => c.id === id)
    // A word the record has too most likely means that.
    onChange(next ? { methodId: id, values: Object.fromEntries(next.words.map((w) => [w, about.words.includes(w) ? `{{${w}}}` : ''])), note: request?.note ?? false } : null)
  }
  if (!choices.length && !request)
    return (
      <p className="small">
        There are none to choose from yet. <Link to="/rest-requests">Set up a REST request</Link> first.
      </p>
    )
  return (
    <>
      <label>
        REST request
        <select value={request?.methodId ?? ''} onChange={(e) => pick(e.target.value)}>
          <option value="">None</option>
          {request && !chosen && <option value={request.methodId}>One that was deleted</option>}
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.request}: {c.name} ({c.method})
            </option>
          ))}
        </select>
      </label>
      {request && chosen && (
        <>
          {chosen.words.map((w) => (
            <label key={w}>
              {w}
              <input maxLength={2000} value={request.values[w] ?? ''} onChange={(e) => onChange({ ...request, values: { ...request.values, [w]: e.target.value } })} autoComplete="off" />
            </label>
          ))}
          {chosen.words.length > 0 && <p className="hint">From the record, you can use {about.words.map((w) => `{{${w}}}`).join(', ')}.</p>}
          {about.acts.includes('note') && (
            <label className="check">
              <input type="checkbox" checked={request.note} onChange={(e) => onChange({ ...request, note: e.target.checked })} />
              Add the answer to the ticket as a work note
            </label>
          )}
        </>
      )}
    </>
  )
}
