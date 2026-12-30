// What the pages of desk records (problems, changes, assets) are built from.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api, ApiError, formatDate, STATUS_LABEL, type Activity, type Group, type TicketStatus } from './api'

/** One run of a button or form: busy while it works, the API's own words when it fails. */
export function useRun(onDone: () => void, fallback = 'Could not save. Try again.') {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(work: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await work()
      onDone()
      return true
    } catch (e) {
      setError(e instanceof ApiError ? e.message : fallback)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}

export function ErrorLine({ children }: { children?: string }) {
  return children ? (
    <p role="alert" className="error">
      {children}
    </p>
  ) : null
}

/** Shown until a page or a part of it has its records. */
export const Loading = () => (
  <p className="muted" role="status">
    Loading…
  </p>
)

export interface Move<S extends string> {
  to: S
  requires?: string
}

/**
 * The buttons that move a record along its workflow. One that asks for a note opens a box first;
 * `extra` adds inputs to that box, read back as form data.
 */
export function StatusActions<S extends string>({
  moves,
  label,
  prompt,
  primary,
  extra,
  onMove,
  children,
}: {
  moves: Move<S>[]
  label: (to: S) => string
  prompt: (move: Move<S>) => string
  /** The moves drawn as the main button. */
  primary: S[]
  extra?: (move: Move<S>) => ReactNode
  /** Makes the move; throws to show why not. */
  onMove: (to: S, note: string | undefined, form?: FormData) => Promise<unknown>
  children?: ReactNode
}) {
  const [pending, setPending] = useState<Move<S> | null>(null)
  const { busy, error, setError, run } = useRun(() => setPending(null), 'Could not update it. Try again.')
  if (!moves.length && !children) return null
  return (
    <div className="actionbar">
      {!pending &&
        moves.map((m) => (
          <button
            key={m.to}
            className={primary.includes(m.to) ? '' : 'secondary'}
            disabled={busy}
            onClick={() => {
              setError('')
              if (m.requires || extra?.(m)) setPending(m)
              else void run(() => onMove(m.to, undefined))
            }}
          >
            {label(m.to)}
          </button>
        ))}
      {!pending && children}
      {pending && (
        <form
          className="noteform"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            void run(() => onMove(pending.to, String(form.get('note') ?? '') || undefined, form))
          }}
        >
          {pending.requires && (
            <label>
              {prompt(pending)}
              <textarea name="note" rows={3} required autoFocus maxLength={20000} />
            </label>
          )}
          {extra?.(pending)}
          <div className="row">
            <button type="submit" disabled={busy}>
              {busy ? 'Saving…' : label(pending.to)}
            </button>
            <button type="button" className="secondary" onClick={() => (setPending(null), setError(''))}>
              Back
            </button>
          </div>
        </form>
      )}
      <ErrorLine>{error}</ErrorLine>
    </div>
  )
}

/** Assignment group and assignee: only the group's active members who work these records can have it. */
export function AssignmentInputs({
  work,
  group,
  assignee,
  show,
  required,
}: {
  work: 'problems' | 'changes'
  group?: { id: string; name: string } | null
  assignee?: { id: string; name: string } | null
  show: (key: string) => boolean
  required: (key: string) => boolean
}) {
  const [groups, setGroups] = useState<Group[] | null>(null)
  const [groupId, setGroupId] = useState(group?.id ?? '')
  useEffect(() => {
    api<Group[]>('/groups').then(setGroups).catch(() => setGroups([]))
  }, [])
  const chosen = groups?.find((g) => g.id === groupId)
  // Whoever has it now stays choosable, so saving something else doesn't take it from them.
  const people = chosen?.members.filter((m) => m.active && (m.works?.[work] !== false || m.id === assignee?.id)) ?? (assignee && groupId === (group?.id ?? '') ? [assignee] : [])
  return (
    <>
      <label hidden={!show('group')}>
        Assignment group
        <select name="assignedGroupId" value={groupId} onChange={(e) => setGroupId(e.target.value)} required={show('group') && required('group')}>
          <option value="">Not assigned</option>
          {!groups && group && <option value={group.id}>{group.name}</option>}
          {groups?.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label hidden={!show('assignee')}>
        Assigned to
        <select
          name="assigneeId"
          key={`${groupId}:${people.map((p) => p.id).join()}`}
          defaultValue={people.some((p) => p.id === assignee?.id) ? assignee!.id : ''}
          required={show('assignee') && required('assignee')}
          disabled={!groupId && !people.length}
        >
          <option value="">{groupId ? 'Nobody yet (group queue)' : 'Choose a group first'}</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
    </>
  )
}

/** What AssignmentInputs hold, for a request body. */
export const readAssignment = (form: FormData) => ({
  assignedGroupId: String(form.get('assignedGroupId') ?? '') || null,
  assigneeId: String(form.get('assigneeId') ?? '') || null,
})

/** An automation rule's own entry, the same on every kind of record. */
export const byRule = (a: Activity) => (a.action === 'rule_ran' ? `ran the rule “${String(a.changes?.rule?.to)}”` : null)

/** A record's history, oldest first, each entry in words. */
export function History({ activity, describe }: { activity: Activity[]; describe: (a: Activity) => string }) {
  return (
    <>
      <h2>History</h2>
      <ol className="feed">
        {activity.map((a) => (
          <li key={a.id} className="event">
            <span>
              <strong>{a.actor?.name ?? 'System'}</strong> {byRule(a) ?? describe(a)}
            </span>
            <time className="when">{formatDate(a.createdAt)}</time>
          </li>
        ))}
      </ol>
    </>
  )
}

/** "changed priority from P3 to P2, root cause": long text is named, not quoted. */
export function describeEdit(a: Activity, labels: Record<string, string>, long: string[] = []) {
  const parts = Object.entries(a.changes ?? {}).map(([k, v]) => {
    const label = labels[k] ?? k
    if (long.includes(k)) return label
    const text = (x: unknown) => (x === null || x === undefined || x === '' ? 'nothing' : Array.isArray(x) ? x.join(', ') : String(x))
    return `${label} ${v.from !== null && v.from !== undefined && v.from !== '' ? `from ${text(v.from)} ` : ''}to ${text(v.to)}`
  })
  return `changed ${parts.join(', ')}`
}

export interface LinkedRecord {
  id: string
  number: string
  title: string
  status: string
}

/**
 * Records linked to this one, with a box to link another by its number. Without `onAdd` and
 * `onRemove` it's read-only.
 */
export function LinkedRecords({
  id,
  title,
  items,
  to,
  state = (s) => ({ className: s, label: STATUS_LABEL[s as TicketStatus] ?? s }),
  empty,
  addLabel,
  numberHint,
  onAdd,
  onRemove,
  children,
}: {
  id: string
  title: string
  items: LinkedRecord[]
  to: (item: LinkedRecord) => string
  state?: (status: string) => { className: string; label: string }
  empty: string
  addLabel?: string
  numberHint?: string
  onAdd?: (number: string) => Promise<unknown>
  onRemove?: (item: LinkedRecord) => Promise<unknown>
  children?: ReactNode
}) {
  const [adding, setAdding] = useState(false)
  const { busy, error, setError, run } = useRun(() => setAdding(false), 'Could not change the link. Try again.')
  return (
    <section className="related-list ticket-links" aria-labelledby={id}>
      <div className="related-list-head">
        <h2 id={id}>{title}</h2>
        <span className="related-list-actions">
          {children}
          {onAdd && !adding && (
            <button type="button" className="secondary small" onClick={() => setAdding(true)}>
              {addLabel}
            </button>
          )}
        </span>
      </div>
      {adding && onAdd && (
        <form
          className="link-form"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const number = String(new FormData(e.currentTarget).get('number') ?? '').trim()
            if (number) void run(() => onAdd(number.toUpperCase()))
          }}
        >
          <label>
            Number
            <input name="number" placeholder={numberHint} autoFocus required maxLength={60} />
          </label>
          <button type="submit" disabled={busy}>
            {addLabel}
          </button>
          <button type="button" className="secondary" onClick={() => (setAdding(false), setError(''))}>
            Cancel
          </button>
        </form>
      )}
      <ErrorLine>{error}</ErrorLine>
      {items.length ? (
        <ul className="link-list">
          {items.map((t) => {
            const s = state(t.status)
            return (
              <li key={t.id}>
                <Link to={to(t)}>{t.number}</Link>
                <span className="link-title">{t.title}</span>
                <span className={`state ${s.className}`}>{s.label}</span>
                {onRemove && (
                  <button type="button" className="link" disabled={busy} onClick={() => void run(() => onRemove(t))} aria-label={`Remove the link to ${t.number}`}>
                    Remove
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="muted small">{empty}</p>
      )}
    </section>
  )
}

export function PrioritySelect({ value, name = 'priority', labels }: { value: string; name?: string; labels: Record<string, string> }) {
  return (
    <label>
      Priority
      <select name={name} defaultValue={value}>
        {Object.entries(labels).map(([k, label]) => (
          <option key={k} value={k}>
            {label}
          </option>
        ))}
      </select>
    </label>
  )
}
