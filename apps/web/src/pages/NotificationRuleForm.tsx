import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, formatDate, ROLE_LABEL, type Group, type User } from '../api'
import { decodeConditions, encodeConditions, type Condition } from '../conditions'
import { useTables } from '../fields'
import { blank, complete, ConditionRows } from '../FilterBuilder'
import { Link } from '../nav/Link'
import { changesRecords, NO_ACTIONS, RULE_TABLE_LABEL, ruleFields, type RuleDetail, type RuleInput, type RuleOptions, type RuleTable } from '../notificationRules'
import { Picker } from '../Picker'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import { RuleActionsEditor } from '../RuleActionsEditor'
import { RuleRequestEditor } from '../RuleRequestEditor'
import type { RestChoice } from '../restRequests'

const LISTS: Record<RuleTable, string> = {
  incidents: '/incidents',
  requests: '/requests',
  subtasks: '/subtasks',
  problems: '/problems',
  changes: '/changes',
  assets: '/assets',
  companies: '/companies',
  contacts: '/contacts',
  deals: '/deals',
}
const BACK = { to: '/notification-rules', label: 'Automation rules' }
const subjectFor = (table: RuleTable) => (table === 'contacts' ? '{{title}}' : '{{number}}: {{title}}')
const NEW: RuleInput = {
  name: '',
  table: 'incidents',
  conditions: 'priority=P1',
  recipients: { people: [], userIds: [], groupIds: [], roles: ['manager'] },
  subject: subjectFor('incidents'),
  message: '',
  byEmail: true,
  inApp: true,
  repeatHours: null,
  tellExisting: false,
  actions: NO_ACTIONS,
  active: true,
}
const REPEATS: [number, string][] = [
  [1, 'Every hour'],
  [4, 'Every 4 hours'],
  [24, 'Every day'],
  [72, 'Every 3 days'],
  [168, 'Every week'],
]

/** One rule: what it watches, what it does to the record, who it tells, and what it says. */
export default function NotificationRuleForm({ me }: { me: User }) {
  const { id } = useParams()
  const { tables } = useTables()
  const [rule, setRule] = useState<RuleDetail | null>(null)
  const [options, setOptions] = useState<RuleOptions | null>(null)
  const [people, setPeople] = useState<(User & { active: boolean })[]>([])
  const [groups, setGroups] = useState<Group[]>([])
  const [requests, setRequests] = useState<RestChoice[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([api<RuleOptions>('/notification-rules/options'), api<(User & { active: boolean })[]>('/users'), api<Group[]>('/groups'), id ? api<RuleDetail>(`/notification-rules/${id}`) : null, api<RestChoice[]>('/rest-requests/methods')])
      .then(([o, u, g, r, q]) => {
        setRequests(q)
        setOptions(o)
        setPeople(u)
        setGroups(g)
        setRule(r)
      })
      .catch((e) => setError(e instanceof ApiError && e.status === 404 ? 'No such rule.' : 'Could not load the rule. Reload the page to try again.'))
  }, [id])
  if (!options || (id && !rule) || !tables.incidents)
    return (
      <section className="narrow-wide">
        <RecordHeader back={BACK} title="Automation rule" />
        {error ? <ErrorLine>{error}</ErrorLine> : <Loading />}
      </section>
    )
  return <RuleEditor key={rule?.id ?? 'new'} me={me} rule={rule} options={options} people={people} groups={groups} requests={requests} onSaved={setRule} />
}

function RuleEditor({ me, rule, options, people, groups, requests, onSaved }: { me: User; rule: RuleDetail | null; options: RuleOptions; people: (User & { active: boolean })[]; groups: Group[]; requests: RestChoice[]; onSaved: (rule: RuleDetail) => void }) {
  const navigate = useNavigate()
  const { tables } = useTables()
  const [draft, setDraft] = useState<RuleInput>(() => rule ?? NEW)
  const fields = useMemo(() => ruleFields(me, draft.table, tables), [me, draft.table, tables])
  const [rows, setRows] = useState<Condition[]>(() => decodeConditions(draft.conditions, fields))
  const [notice, setNotice] = useState('')
  const [preview, setPreview] = useState<{ for: string; total: number; examples: { id: string; text: string }[] } | { for: string; problem: string } | null>(null)
  const message = useRef<HTMLTextAreaElement>(null)
  const { busy, error, run } = useRun(() => {})
  const set = (change: Partial<RuleInput>) => {
    setNotice('')
    setDraft((d) => ({ ...d, ...change }))
  }
  const tell = (change: Partial<RuleInput['recipients']>) => set({ recipients: { ...draft.recipients, ...change } })
  const { people: onIt, userIds, groupIds, roles } = draft.recipients
  const tells = !!(onIt.length || userIds.length || groupIds.length || roles.length)
  const about = options.tables.find((t) => t.key === draft.table)!
  const conditions = encodeConditions(rows)
  const ready = rows.every(complete)
  // Conditions on fields that have gone since can't be shown: saving would drop them.
  const lost = !!rule && rule.table === draft.table && decodeConditions(rule.conditions, fields).length < rule.conditions.split('^').filter(Boolean).length

  // How many records meet the conditions now, a moment after they stop changing.
  const asked = `${draft.table}|${conditions}`
  useEffect(() => {
    if (!ready) return
    let current = true
    const timer = setTimeout(() => {
      api<{ total: number; examples: { id: string; text: string }[] }>('/notification-rules/preview', { body: { table: draft.table, conditions } })
        .then((p) => current && setPreview({ for: asked, ...p }))
        .catch((e) => current && setPreview({ for: asked, problem: e instanceof ApiError ? e.message : 'Could not count the records' }))
    }, 500)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [ready, asked, draft.table, conditions])
  const shown = ready && preview?.for === asked ? preview : null

  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item])
  const chosen = draft.recipients.userIds.map((id) => {
    const p = people.find((x) => x.id === id) ?? rule?.users.find((x) => x.id === id)
    return { id, label: p ? `${p.name}${p.active ? '' : ' (inactive)'}` : 'Someone removed' }
  })
  const chosenGroups = draft.recipients.groupIds.map((id) => ({ id, label: groups.find((g) => g.id === id)?.name ?? 'A deleted group' }))

  function changeTable(table: RuleTable) {
    const next = options.tables.find((t) => t.key === table)!
    setRows([])
    set({
      table,
      // Another table has other fields and statuses: only what it does afresh can be right.
      actions: NO_ACTIONS,
      recipients: { ...draft.recipients, people: draft.recipients.people.filter((p) => next.people.some((x) => x.key === p)) },
      ...(draft.subject === subjectFor(draft.table) && { subject: subjectFor(table) }),
    })
  }
  function insert(word: string) {
    const box = message.current
    const at = box?.selectionStart ?? draft.message.length
    const text = `{{${word}}}`
    set({ message: draft.message.slice(0, at) + text + draft.message.slice(box?.selectionEnd ?? at) })
    requestAnimationFrame(() => {
      box?.focus()
      box?.setSelectionRange(at + text.length, at + text.length)
    })
  }
  function save(event: FormEvent) {
    event.preventDefault()
    setNotice('')
    const { name, table, recipients, subject, message, byEmail, inApp, repeatHours, tellExisting, actions, active } = draft
    const body: RuleInput = { name, table, conditions, recipients, subject, message, byEmail, inApp, repeatHours, tellExisting, actions, active }
    void run(async () => {
      const saved = await api<RuleDetail>(`/notification-rules${rule ? `/${rule.id}` : ''}`, { method: rule ? 'PUT' : 'POST', body })
      if (!rule) return navigate(`/notification-rules/${saved.id}`, { replace: true })
      setDraft(saved)
      onSaved(saved)
      setNotice(saved.active ? 'Saved. The next check, within a minute, uses it.' : 'Saved. The rule is off.')
    })
  }
  function test() {
    setNotice('')
    void run(async () => {
      const said = await api<{ about: string; meets: boolean }>(`/notification-rules/${rule!.id}/test`, { method: 'POST' })
      setNotice(`Sent to you alone, about ${said.about}.${said.meets ? '' : ' No record meets the conditions now, so it’s about another one.'}`)
    })
  }
  const remove = () => {
    if (window.confirm(`Delete the rule ${rule!.name}? It stops at once.`)) void run(async () => navigate((await api(`/notification-rules/${rule!.id}`, { method: 'DELETE' }), '/notification-rules')))
  }

  return (
    <section className="rule-form">
      <RecordHeader
        back={BACK}
        title={rule ? rule.name : 'New automation rule'}
        meta="It acts when a record starts to meet the conditions, once, and again only if it stops and later meets them."
        actions={
          rule && (
            <>
              {tells && (
                <button type="button" className="secondary" disabled={busy} onClick={test}>
                  Send me a test
                </button>
              )}
              <button type="button" className="secondary" disabled={busy} onClick={remove}>
                Delete
              </button>
            </>
          )
        }
      />
      {rule?.active && rule.lastError && <ErrorLine>{`The last check failed: ${rule.lastError}.`}</ErrorLine>}
      <div className="record-grid">
        <form className="form" onSubmit={save}>
          <label>
            Name
            <input required minLength={2} maxLength={80} value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="P1 incidents to managers" />
          </label>
          <label>
            Watch
            <select value={draft.table} onChange={(e) => changeTable(e.target.value as RuleTable)}>
              {options.tables.map((t) => (
                <option key={t.key} value={t.key}>
                  {RULE_TABLE_LABEL[t.key]}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>When a record meets these conditions</legend>
            {lost && (
              <p className="error" role="alert">
                Some of this rule’s conditions use fields that aren’t here any more. Saving leaves them out.
              </p>
            )}
            <ConditionRows
              fields={fields}
              rows={rows}
              onChange={(next) => {
                setNotice('')
                setRows(next)
              }}
            />
            {rows.length === 0 && <p className="muted small">No conditions: every new record.</p>}
            <div>
              <button type="button" className="secondary small" disabled={rows.length >= 30} onClick={() => setRows([...rows, blank(fields[0])])}>
                <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                Add condition
              </button>
            </div>
          </fieldset>
          <fieldset>
            <legend>Change the record</legend>
            <p className="hint">Done as the admin who last saved the rule, and shown in the record’s history.</p>
            <RuleActionsEditor about={about} actions={draft.actions} fields={(tables[draft.table]?.fields ?? []).filter((f) => !f.builtIn && f.active)} people={people} groups={groups} onChange={(change) => set({ actions: { ...draft.actions, ...change } })} />
          </fieldset>
          <fieldset>
            <legend>Call another system</legend>
            <p className="hint">Sent once for each record, within seconds. If it fails it isn’t sent again: the request’s page says how it went.</p>
            <RuleRequestEditor about={about} request={draft.actions.request} choices={requests} onChange={(request) => set({ actions: { ...draft.actions, request } })} />
          </fieldset>
          <fieldset>
            <legend>Tell</legend>
            <p className="hint">Each person hears only about records they can open.</p>
            <div className="check-grid">
              {about.people.map((p) => (
                <label key={p.key} className="check">
                  <input type="checkbox" checked={draft.recipients.people.includes(p.key)} onChange={() => tell({ people: toggle(draft.recipients.people, p.key) })} />
                  {p.label}
                </label>
              ))}
            </div>
            <Picker label="People" add="Add a person" chosen={chosen} choices={people.filter((p) => p.active).map((p) => ({ id: p.id, label: p.name }))} onChange={(userIds) => tell({ userIds })} />
            <Picker label="Groups" add="Add a group" chosen={chosenGroups} choices={groups.map((g) => ({ id: g.id, label: g.name }))} onChange={(groupIds) => tell({ groupIds })} />
            <span id="rule-roles" className="field-label">Everyone with a role</span>
            <div className="check-grid" role="group" aria-labelledby="rule-roles">
              {options.roles.map((r) => (
                <label key={r} className="check">
                  <input type="checkbox" checked={draft.recipients.roles.includes(r)} onChange={() => tell({ roles: toggle(draft.recipients.roles, r) })} />
                  {ROLE_LABEL[r]}
                </label>
              ))}
            </div>
          </fieldset>
          {tells && (
            <>
              <label>
                Subject
                <input required maxLength={150} value={draft.subject} onChange={(e) => set({ subject: e.target.value })} />
              </label>
              <label>
                Message
                <textarea ref={message} rows={4} maxLength={2000} value={draft.message} onChange={(e) => set({ message: e.target.value })} placeholder="Someone should look at this within 15 minutes." />
              </label>
              <div className="rule-words" role="group" aria-label="Add to the message">
                <span className="hint">From the record:</span>
                {about.words.map((w) => (
                  <button key={w} type="button" className="secondary small" onClick={() => insert(w)}>{`{{${w}}}`}</button>
                ))}
              </div>
              <div className="check-grid">
                <label className="check">
                  <input type="checkbox" checked={draft.byEmail} onChange={(e) => set({ byEmail: e.target.checked })} />
                  By email
                </label>
                <label className="check">
                  <input type="checkbox" checked={draft.inApp} onChange={(e) => set({ inApp: e.target.checked })} />
                  Under the bell in FlowDesk
                </label>
              </div>
              <label>
                Remind them while it still meets the conditions
                <select value={draft.repeatHours ?? ''} onChange={(e) => set({ repeatHours: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Don’t remind</option>
                  {[...REPEATS, ...(draft.repeatHours && !REPEATS.some(([h]) => h === draft.repeatHours) ? [[draft.repeatHours, `Every ${draft.repeatHours} hours`] as [number, string]] : [])].map(([hours, label]) => (
                    <option key={hours} value={hours}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label className="check">
            <input type="checkbox" checked={draft.tellExisting} onChange={(e) => set({ tellExisting: e.target.checked })} />
            <span>
              Also act on records that already meet the conditions
              <span className="hint">When the rule is made, turned on, or its conditions change. Otherwise only later ones count.</span>
            </span>
          </label>
          <label className="check">
            <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} />
            On
          </label>
          <Notice error={error} notice={notice} />
          <div className="actions">
            <button type="submit" disabled={busy || !ready}>
              {rule ? 'Save changes' : 'Create rule'}
            </button>
          </div>
        </form>
        <aside className="record-side">
          <article className="panel" aria-live="polite">
            <h2>Meets the conditions now</h2>
            {!shown ? (
              <p className="muted small">{ready ? 'Counting…' : 'Finish the conditions to count the records.'}</p>
            ) : 'problem' in shown ? (
              <p className="error">{shown.problem}</p>
            ) : (
              <>
                <p>
                  <Link to={`${LISTS[draft.table]}${conditions ? `?filter=${encodeURIComponent(conditions)}` : ''}`}>
                    {shown.total} {shown.total === 1 ? 'record' : 'records'}
                  </Link>
                </p>
                <ul className="rule-matches">
                  {shown.examples.map((e) => (
                    <li key={e.id}>{e.text}</li>
                  ))}
                </ul>
              </>
            )}
          </article>
          {rule && (changesRecords(rule.actions) || rule.actions.request || rule.runs.length > 0) && (
            <article className="panel">
              <h2>Changed lately</h2>
              {rule.runs.length === 0 ? (
                <p className="muted small">Nothing yet.</p>
              ) : (
                <ul className="rule-sent">
                  {rule.runs.map((r) => (
                    <li key={r.id}>
                      {r.record}
                      <span className={r.ok ? 'small' : 'small error'}>{r.result}</span>
                      <span className="muted small">{formatDate(r.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          )}
          {rule && (
            <article className="panel">
              <h2>Told lately</h2>
              {rule.sent.length === 0 ? (
                <p className="muted small">Nobody yet.</p>
              ) : (
                <ul className="rule-sent">
                  {rule.sent.map((s) => (
                    <li key={s.id}>
                      {s.title}
                      <span className="muted small">
                        {s.to}, {formatDate(s.createdAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          )}
        </aside>
      </div>
    </section>
  )
}
