import { useEffect, useState } from 'react'
import { api, ApiError, ACCESS_TABLE_LABEL, ACCESS_TABLES, ROLE_LABEL, ROLES, type AccessLevel, type AccessTable, type Role } from '../api'
import { Notice, RecordHeader } from '../Record'

type Matrix = Record<AccessTable, Record<Role, AccessLevel>>
interface Rules {
  matrix: Matrix
  defaults: Matrix
  floor: Partial<Record<AccessTable, Partial<Record<Role, AccessLevel>>>>
}

const LEVELS: AccessLevel[] = ['none', 'read', 'write']
const LEVEL_LABEL: Record<AccessLevel, string> = { none: 'No access', read: 'Read', write: 'Read and write' }
const RANK: Record<AccessLevel, number> = { none: 0, read: 1, write: 2 }

/** What each table means for each level, so an admin knows what they're granting. */
const MEANS: Record<AccessTable, string> = {
  incidents: 'Read: see incidents (requesters only their own). Write: report them and reply.',
  requests: 'Read: see requests (requesters only their own). Write: raise them and reply.',
  users: 'Read: the user directory. Write: create, change roles, deactivate, reset passwords.',
  groups: 'Read: groups and members. Write: create groups and change members.',
  categories: 'Everyone reads them for the ticket form. Write: add categories and set routing.',
  catalog: 'Everyone reads it to request things. Write: edit items, forms and approvers.',
  knowledge: 'Read: published articles. Write: draft, publish and archive.',
  reports: 'Read: the dashboard figures across every ticket.',
}

/**
 * Admin: how far each role reaches into each table. A person with several roles gets the
 * widest. The API enforces the same rules; per-ticket rules (own tickets only) still apply.
 */
export default function Access() {
  const [rules, setRules] = useState<Rules | null>(null)
  const [draft, setDraft] = useState<Matrix | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<Rules>('/access')
      .then((r) => {
        setRules(r)
        setDraft(structuredClone(r.matrix))
      })
      .catch(() => setError('Could not load the access rules'))
  }, [])

  if (!rules || !draft) {
    return (
      <section>
        <RecordHeader title="Access by role" />
        {error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>}
      </section>
    )
  }

  const changed = ACCESS_TABLES.flatMap((t) => ROLES.filter((r) => draft[t][r] !== rules.matrix[t][r]).map((r) => ({ table: t, role: r, level: draft[t][r] })))
  const floorOf = (t: AccessTable, r: Role) => rules.floor[t]?.[r] ?? 'none'

  async function save(next: { table: AccessTable; role: Role; level: AccessLevel }[], message: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const saved = await api<Rules>('/access', { method: 'PUT', body: { rules: next } })
      setRules(saved)
      setDraft(structuredClone(saved.matrix))
      setNotice(message)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the access rules')
    } finally {
      setBusy(false)
    }
  }

  const defaults = ACCESS_TABLES.flatMap((t) => ROLES.map((r) => ({ table: t, role: r, level: rules.defaults[t][r] })))
  const isDefault = ACCESS_TABLES.every((t) => ROLES.every((r) => rules.matrix[t][r] === rules.defaults[t][r] || RANK[floorOf(t, r)] > RANK[rules.defaults[t][r]]))

  return (
    <section>
      <RecordHeader
        title="Access by role"
        meta="Who can read and change each table. Someone with several roles gets the widest access of them."
        related={[
          { to: '/users', label: 'Users' },
          { to: '/groups', label: 'Groups' },
        ]}
      />
      <div className="access-wrap">
        <table className="tickets access">
          <thead>
            <tr>
              <th>Table</th>
              {ROLES.map((r) => (
                <th key={r}>{ROLE_LABEL[r]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ACCESS_TABLES.map((t) => (
              <tr key={t}>
                <td>
                  <strong className="access-table">{ACCESS_TABLE_LABEL[t]}</strong>
                  <span className="meta">{MEANS[t]}</span>
                </td>
                {ROLES.map((r) => {
                  const floor = floorOf(t, r)
                  const value = draft[t][r]
                  const dirty = value !== rules.matrix[t][r]
                  const locked = floor === 'write'
                  return (
                    <td key={r} className={`access-cell level-${value}${dirty ? ' dirty' : ''}`}>
                      <select
                        aria-label={`${ROLE_LABEL[r]} access to ${ACCESS_TABLE_LABEL[t]}`}
                        value={value}
                        disabled={locked || busy}
                        onChange={(e) => setDraft({ ...draft, [t]: { ...draft[t], [r]: e.target.value as AccessLevel } })}
                      >
                        {LEVELS.map((l) => (
                          <option key={l} value={l} disabled={RANK[l] < RANK[floor]}>
                            {LEVEL_LABEL[l]}
                          </option>
                        ))}
                      </select>
                      {locked && <span className="access-note">Always, so admins can't be locked out</span>}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Notice error={error} notice={notice} />
      <div className="actions access-actions">
        <button className="secondary" disabled={busy || isDefault} onClick={() => confirm('Put every table back to the access FlowDesk shipped with?') && save(defaults, 'Back to the default access.')}>
          Reset to defaults
        </button>
        <button className="secondary" disabled={busy || !changed.length} onClick={() => setDraft(structuredClone(rules.matrix))}>
          Discard changes
        </button>
        <button disabled={busy || !changed.length} onClick={() => save(changed, `Saved ${changed.length} ${changed.length === 1 ? 'change' : 'changes'}. They apply at once; menus change when people next open FlowDesk.`)}>
          {busy ? 'Saving…' : changed.length ? `Save ${changed.length} ${changed.length === 1 ? 'change' : 'changes'}` : 'Save'}
        </button>
      </div>
    </section>
  )
}
