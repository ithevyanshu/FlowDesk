import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, can, type User } from '../api'
import { decodeConditions, encodeConditions, type Condition } from '../conditions'
import { useTables, type Tables } from '../fields'
import { blank, complete, ConditionRows } from '../FilterBuilder'
import { RULE_TABLE_LABEL, ruleFields, type RuleTable } from '../notificationRules'
import { Picker } from '../Picker'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import { ReportView } from '../ReportView'
import { hourLabel, WEEKDAYS, type ReportColumn, type ReportDefinition, type ReportResult, type ReportSchedule, type SavedReport } from '../savedReports'

const START: Record<RuleTable, string[]> = {
  incidents: ['number', 'title', 'priority', 'status', 'assignment_group', 'created_at'],
  requests: ['number', 'title', 'priority', 'status', 'assignment_group', 'created_at'],
  subtasks: ['number', 'title', 'status', 'assignment_group', 'created_at'],
  problems: ['number', 'title', 'priority', 'status', 'created_at'],
  changes: ['number', 'title', 'type', 'status', 'planned_start'],
  assets: ['tag', 'name', 'class', 'status', 'owner'],
  companies: ['number', 'name', 'status', 'owner'],
  contacts: ['name', 'email', 'company'],
  deals: ['number', 'title', 'stage', 'value', 'expected_close', 'owner'],
}
const startFor = (table: RuleTable): ReportDefinition => ({
  table,
  conditions: '',
  kind: 'list',
  columns: START[table],
  sort: null,
  groupBy: ['assets', 'companies'].includes(table) ? 'status' : table === 'contacts' ? 'company' : table === 'deals' ? 'stage' : 'status',
  period: 'month',
  measure: 'count',
  measureOf: '',
})
const WEEKLY: ReportSchedule = { every: 'week', weekday: 1, day: 1, hour: 9, userIds: [] }

export default function ReportForm({ me }: { me: User }) {
  const { id } = useParams()
  const { tables } = useTables()
  const [report, setReport] = useState<SavedReport | null>(null)
  const [people, setPeople] = useState<{ id: string; name: string }[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([api<{ id: string; name: string }[]>('/saved-reports/people'), id ? api<SavedReport>(`/saved-reports/${id}`) : null])
      .then(([p, r]) => {
        if (r && !r.canChange) return setError('Only the person who made it, or an admin, can change it.')
        setReport(r)
        setPeople(p)
      })
      .catch((e) => setError(e instanceof ApiError && e.status === 404 ? 'No such report.' : 'Could not load the report. Reload the page to try again.'))
  }, [id])
  if (!people || !tables.incidents)
    return (
      <section>
        <RecordHeader back={{ to: '/reports', label: 'Reports' }} title="Report" />
        {error ? <ErrorLine>{error}</ErrorLine> : <Loading />}
      </section>
    )
  return <Editor key={report?.id ?? 'new'} me={me} report={report} people={people} tables={tables} />
}

function Editor({ me, report, people, tables }: { me: User; report: SavedReport | null; people: { id: string; name: string }[]; tables: Tables }) {
  const navigate = useNavigate()
  const choices = (Object.keys(RULE_TABLE_LABEL) as RuleTable[]).filter((t) => can(me, t, 'read'))
  const [name, setName] = useState(report?.name ?? '')
  const [shared, setShared] = useState(report?.shared ?? false)
  const [schedule, setSchedule] = useState(report?.schedule ?? null)
  const [d, setD] = useState<ReportDefinition>(() => report?.definition ?? startFor(choices[0] ?? 'incidents'))
  const fields = useMemo(() => ruleFields(me, d.table, tables), [me, d.table, tables])
  const [rows, setRows] = useState<Condition[]>(() => decodeConditions(d.conditions, fields))
  const [columns, setColumns] = useState<{ table: RuleTable; list: ReportColumn[] } | null>(null)
  const [preview, setPreview] = useState<{ for: string; result: ReportResult } | { for: string; problem: string } | null>(null)
  const { busy, error, run } = useRun(() => {})
  const set = (change: Partial<ReportDefinition>) => setD((x) => ({ ...x, ...change }))
  const lost = !!report && report.definition.table === d.table && decodeConditions(report.definition.conditions, fields).length < report.definition.conditions.split('^').filter(Boolean).length

  useEffect(() => {
    let current = true
    api<ReportColumn[]>(`/saved-reports/columns/${d.table}`)
      .then((list) => current && setColumns({ table: d.table, list }))
      .catch(() => current && setColumns({ table: d.table, list: [] }))
    return () => {
      current = false
    }
  }, [d.table])
  const all = columns?.table === d.table ? columns.list : []
  const numbers = all.filter((c) => c.kind === 'number')
  const by = all.find((c) => c.key === d.groupBy)
  const labelOf = (key: string) => all.find((c) => c.key === key)?.label ?? key

  const definition: ReportDefinition = { ...d, conditions: encodeConditions(rows), measureOf: d.measure === 'count' ? '' : d.measureOf }
  const ready = rows.every(complete) && (d.kind === 'list' ? d.columns.length > 0 : !!d.groupBy && (d.measure === 'count' || !!d.measureOf))
  const asked = JSON.stringify(definition)
  // What it shows now, a moment after it stops changing.
  useEffect(() => {
    if (!ready) return
    let current = true
    const timer = setTimeout(() => {
      api<ReportResult>('/saved-reports/preview', { body: JSON.parse(asked) })
        .then((result) => current && setPreview({ for: asked, result }))
        .catch((e) => current && setPreview({ for: asked, problem: e instanceof ApiError ? e.message : 'Could not run the report' }))
    }, 500)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [ready, asked])

  function move(i: number, to: number) {
    const next = [...d.columns]
    next.splice(to, 0, ...next.splice(i, 1))
    set({ columns: next })
  }
  function save(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const saved = await api<SavedReport>(`/saved-reports${report ? `/${report.id}` : ''}`, { method: report ? 'PUT' : 'POST', body: { name, definition, shared, schedule } })
      navigate(`/reports/${saved.id}`)
    })
  }
  const remove = () => {
    if (window.confirm(`Delete the report ${report!.name}?`))
      void run(async () => {
        await api(`/saved-reports/${report!.id}`, { method: 'DELETE' })
        navigate('/reports')
      })
  }
  const chosen = (schedule?.userIds ?? []).map((id) => ({ id, label: people.find((p) => p.id === id)?.name ?? 'Someone who left' }))

  return (
    <section className="rule-form report-form">
      <RecordHeader
        back={report ? { to: `/reports/${report.id}`, label: report.name } : { to: '/reports', label: 'Reports' }}
        title={report ? 'Edit report' : 'New report'}
        actions={
          report && (
            <button type="button" className="secondary" disabled={busy} onClick={remove}>
              Delete
            </button>
          )
        }
      />
      <div className="record-grid">
        <form className="form" onSubmit={save}>
          <label>
            Name
            <input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Open incidents by group" />
          </label>
          <label>
            About
            <select
              value={d.table}
              onChange={(e) => {
                setRows([])
                setD({ ...startFor(e.target.value as RuleTable), kind: d.kind })
              }}
            >
              {choices.map((t) => (
                <option key={t} value={t}>
                  {RULE_TABLE_LABEL[t]}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>Only records that meet these conditions</legend>
            {lost && (
              <p className="error" role="alert">
                Some of this report’s conditions use fields that aren’t here any more. Saving leaves them out.
              </p>
            )}
            <ConditionRows fields={fields} rows={rows} onChange={setRows} />
            {rows.length === 0 && <p className="muted small">No conditions: every record.</p>}
            <div>
              <button type="button" className="secondary small" disabled={rows.length >= 30} onClick={() => setRows([...rows, blank(fields[0])])}>
                <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                Add condition
              </button>
            </div>
          </fieldset>
          <fieldset>
            <legend>Show</legend>
            <div className="check-grid">
              <label className="check">
                <input type="radio" name="kind" checked={d.kind === 'list'} onChange={() => set({ kind: 'list' })} />
                The records
              </label>
              <label className="check">
                <input type="radio" name="kind" checked={d.kind === 'summary'} onChange={() => set({ kind: 'summary' })} />
                Totals by group
              </label>
            </div>
            {d.kind === 'list' ? (
              <>
                <ol className="report-columns" aria-label="Columns">
                  {d.columns.map((key, i) => (
                    <li key={key}>
                      <span>{labelOf(key)}</span>
                      <button type="button" className="icon secondary" aria-label={`Move ${labelOf(key)} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                        <ArrowUp size={16} strokeWidth={1.5} aria-hidden="true" />
                      </button>
                      <button type="button" className="icon secondary" aria-label={`Move ${labelOf(key)} down`} disabled={i === d.columns.length - 1} onClick={() => move(i, i + 1)}>
                        <ArrowDown size={16} strokeWidth={1.5} aria-hidden="true" />
                      </button>
                      <button type="button" className="icon secondary" aria-label={`Remove ${labelOf(key)}`} onClick={() => set({ columns: d.columns.filter((c) => c !== key) })}>
                        <X size={16} strokeWidth={1.5} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ol>
                <label>
                  Columns
                  <select value="" disabled={d.columns.length >= 30} onChange={(e) => e.target.value && set({ columns: [...d.columns, e.target.value] })}>
                    <option value="">Add a column</option>
                    {all
                      .filter((c) => !d.columns.includes(c.key))
                      .map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="report-pair">
                  <label>
                    Sort by
                    <select value={d.sort?.key ?? ''} onChange={(e) => set({ sort: e.target.value ? { key: e.target.value, dir: d.sort?.dir ?? 'asc' } : null })}>
                      <option value="">Newest first</option>
                      {all.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {d.sort && (
                    <label>
                      Order
                      <select value={d.sort.dir} onChange={(e) => set({ sort: { key: d.sort!.key, dir: e.target.value as 'asc' | 'desc' } })}>
                        <option value="asc">Lowest first, or A to Z</option>
                        <option value="desc">Highest first, or Z to A</option>
                      </select>
                    </label>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="report-pair">
                  <label>
                    Group by
                    <select value={d.groupBy} onChange={(e) => set({ groupBy: e.target.value })}>
                      {all
                        .filter((c) => c.key !== 'sys_id')
                        .map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                    </select>
                  </label>
                  {(by?.kind === 'date' || by?.kind === 'day') && (
                    <label>
                      Each
                      <select value={d.period} onChange={(e) => set({ period: e.target.value as ReportDefinition['period'] })}>
                        <option value="day">Day</option>
                        <option value="week">Week</option>
                        <option value="month">Month</option>
                      </select>
                    </label>
                  )}
                </div>
                <div className="report-pair">
                  <label>
                    Work out
                    <select
                      value={d.measure}
                      onChange={(e) => {
                        const measure = e.target.value as ReportDefinition['measure']
                        set({ measure, measureOf: measure === 'count' ? '' : d.measureOf || (numbers[0]?.key ?? '') })
                      }}
                    >
                      <option value="count">How many records</option>
                      {numbers.length > 0 && <option value="sum">The total of a number</option>}
                      {numbers.length > 0 && <option value="average">The average of a number</option>}
                    </select>
                  </label>
                  {d.measure !== 'count' && (
                    <label>
                      Number
                      <select value={d.measureOf} onChange={(e) => set({ measureOf: e.target.value })}>
                        {numbers.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              </>
            )}
          </fieldset>
          <fieldset>
            <legend>Who gets it</legend>
            <label className="check">
              <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
              <span>
                Everyone on the desk can open it
                <span className="hint">Each person sees only the records they can open.</span>
              </span>
            </label>
            <label className="check">
              <input type="checkbox" checked={!!schedule} onChange={(e) => setSchedule(e.target.checked ? { ...WEEKLY, userIds: [me.id] } : null)} />
              Send it by email
            </label>
            {schedule && (
              <>
                <div className="report-pair">
                  <label>
                    Every
                    <select value={schedule.every} onChange={(e) => setSchedule({ ...schedule, every: e.target.value as ReportSchedule['every'] })}>
                      <option value="day">Day</option>
                      <option value="weekday">Weekday, Monday to Friday</option>
                      <option value="week">Week</option>
                      <option value="month">Month</option>
                    </select>
                  </label>
                  {schedule.every === 'week' && (
                    <label>
                      On
                      <select value={schedule.weekday} onChange={(e) => setSchedule({ ...schedule, weekday: Number(e.target.value) })}>
                        {WEEKDAYS.map((w, i) => (
                          <option key={w} value={i + 1}>
                            {w}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {schedule.every === 'month' && (
                    <label>
                      On day
                      <select value={schedule.day} onChange={(e) => setSchedule({ ...schedule, day: Number(e.target.value) })}>
                        {Array.from({ length: 28 }, (_, i) => (
                          <option key={i} value={i + 1}>
                            {i + 1}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    At
                    <select value={schedule.hour} onChange={(e) => setSchedule({ ...schedule, hour: Number(e.target.value) })}>
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>
                          {hourLabel(h)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <Picker label="To" add="Add a person" chosen={chosen} choices={people.map((p) => ({ id: p.id, label: p.name }))} onChange={(userIds) => setSchedule({ ...schedule, userIds })} />
              </>
            )}
          </fieldset>
          <Notice error={error} notice="" />
          <div className="actions">
            <button type="submit" disabled={busy || !ready || (!!schedule && !schedule.userIds.length)}>
              {report ? 'Save changes' : 'Create report'}
            </button>
          </div>
        </form>
        <aside className="record-side report-preview" aria-live="polite">
          <article className="panel">
            <h2>Now</h2>
            {!ready ? (
              <p className="muted small">Finish the choices to see the report.</p>
            ) : !preview || preview.for !== asked ? (
              <Loading />
            ) : 'problem' in preview ? (
              <p className="error">{preview.problem}</p>
            ) : (
              <ReportView table={d.table} result={preview.result} />
            )}
          </article>
        </aside>
      </div>
    </section>
  )
}
