import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, ApiError, can, formatDate, type User } from '../api'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading } from '../RecordParts'
import { ListTable } from '../ListTable'

type Table = 'incidents' | 'requests' | 'problems' | 'changes' | 'assets' | 'companies' | 'contacts' | 'groups' | 'categories' | 'knowledge'
type Match = 'key' | 'sys_id' | 'none'
type Action = 'create' | 'update' | 'unchanged' | 'error'

interface Target {
  key: string
  label: string
  required?: boolean
  matchOnly?: boolean
}
interface Counts {
  created: number
  updated: number
  unchanged: number
  failed: number
}
interface Result {
  headers: string[]
  mapping: Record<string, string>
  targets: Target[]
  keyField: string
  rows: { row: number; action: Action; ref?: string; message?: string }[]
  counts: Counts
  dryRun: boolean
}
interface ChosenFile {
  name: string
  content: string
  format: 'csv' | 'xml'
}
interface Past {
  id: string
  table: Table
  filename: string
  format: string
  counts: Counts
  created: string[]
  errors: { row: number; message: string }[]
  createdAt: string
  actorName: string
}

const TABLES: { table: Table; label: string; key: string }[] = [
  { table: 'incidents', label: 'Incidents', key: 'number' },
  { table: 'requests', label: 'Service requests', key: 'number' },
  { table: 'problems', label: 'Problems', key: 'number' },
  { table: 'changes', label: 'Changes', key: 'number' },
  { table: 'assets', label: 'Assets', key: 'asset tag' },
  { table: 'companies', label: 'Companies', key: 'name' },
  { table: 'contacts', label: 'Contacts', key: 'email' },
  { table: 'groups', label: 'Groups', key: 'name' },
  { table: 'categories', label: 'Categories', key: 'name' },
  { table: 'knowledge', label: 'Knowledge articles', key: 'slug' },
]
const ACTION_LABEL: Record<Action, string> = { create: 'Create', update: 'Update', unchanged: 'No change', error: 'Error' }

const countsText = (c: Counts) =>
  [
    c.created && `${c.created} new`,
    c.updated && `${c.updated} updated`,
    c.unchanged && `${c.unchanged} unchanged`,
    c.failed && `${c.failed} with errors`,
  ]
    .filter(Boolean)
    .join(', ') || 'nothing'

/**
 * Brings a CSV or XML file into a table: choose the file, check how its columns map to fields and
 * how rows find existing records, see what each row would do, then import. Nothing is written
 * until Import.
 */
export default function DataImport({ me }: { me: User }) {
  const tables = TABLES.filter(({ table }) => can(me, table, 'create') || can(me, table, 'write'))
  const [table, setTable] = useState<Table>(tables[0]?.table ?? 'groups')
  const [file, setFile] = useState<ChosenFile | null>(null)
  const [mapping, setMapping] = useState<Record<string, string> | null>(null)
  const [match, setMatch] = useState<Match>('key')
  const [notify, setNotify] = useState(false)
  const [skipErrors, setSkipErrors] = useState(false)
  const [preview, setPreview] = useState<Result | null>(null)
  const [done, setDone] = useState<(Result & { filename: string }) | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<Past[] | null>(null)
  const isTickets = table === 'incidents' || table === 'requests'
  const chosenFile = file
  const chosenTable = table

  const loadHistory = () =>
    api<Past[]>('/imports')
      .then(setHistory)
      .catch(() => setHistory([]))
  useEffect(() => {
    void loadHistory()
  }, [])

  async function run(dryRun: boolean, next: { file?: ChosenFile; table?: Table; mapping?: Record<string, string> | null; match?: Match } = {}) {
    const file = next.file ?? chosenFile
    const table = next.table ?? chosenTable
    if (!file) return
    // null asks for the suggested mapping; undefined keeps the one on screen.
    const chosenMapping = next.mapping !== undefined ? next.mapping : mapping
    setBusy(true)
    setError('')
    try {
      const result = await api<Result>(`/import/${table}`, {
        body: {
          format: file.format,
          content: file.content,
          filename: file.name,
          match: next.match ?? match,
          ...(chosenMapping && { mapping: chosenMapping }),
          dryRun,
          skipErrors,
          notify,
        },
      })
      setMapping(result.mapping)
      if (dryRun) setPreview(result)
      else {
        setDone({ ...result, filename: file.name })
        setPreview(null)
        setFile(null)
        setMapping(null)
        void loadHistory()
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not read the file.')
    } finally {
      setBusy(false)
    }
  }

  /** A new file or table: start over from the suggested mapping. */
  function restart(next: { file?: ChosenFile | null; table?: Table }) {
    const chosen = next.file !== undefined ? next.file : file
    if (next.file !== undefined) setFile(next.file)
    if (next.table) setTable(next.table)
    setMapping(null)
    setPreview(null)
    setDone(null)
    setError('')
    if (chosen) void run(true, { file: chosen, table: next.table, mapping: null })
  }

  const counts = preview?.counts
  const writes = counts ? counts.created + counts.updated : 0
  const blocked = !!counts && counts.failed > 0 && !skipErrors
  const keyName = TABLES.find((t) => t.table === table)?.key ?? 'name'

  return (
    <section className="data-import">
      <RecordHeader
        title="Import data"
        meta="Add or update records from a CSV or XML file, such as one exported from FlowDesk or another tool. You see what each row will do before anything changes."
        related={[
          ...(can(me, 'users', 'create') ? [{ to: '/users/import', label: 'Import people' }] : []),
          { to: '/tables', label: 'Tables and fields' },
        ]}
      />

      <div className="form import-form">
        <div className="import-pick">
          <label>
            Table
            <select value={table} onChange={(e) => restart({ table: e.target.value as Table })}>
              {tables.map((t) => (
                <option key={t.table} value={t.table}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            File (CSV or XML, up to 2,000 rows)
            <input
              type="file"
              accept=".csv,.xml,text/csv,application/xml,text/xml"
              onClick={(e) => (e.currentTarget.value = '')}
              onChange={async (e) => {
                const chosen = e.target.files?.[0]
                if (!chosen) return restart({ file: null })
                const format = /\.xml$/i.test(chosen.name) || chosen.type.includes('xml') ? 'xml' : 'csv'
                restart({ file: { name: chosen.name, content: await chosen.text(), format } })
              }}
            />
          </label>
        </div>

        <ErrorLine>{error}</ErrorLine>

        {preview && mapping && (
          <>
            <h2 className="form-title">Columns</h2>
            <p className="muted">Each column fills the field beside it. Columns set to Ignore aren’t read.</p>
            <table className="tickets admin import-mapping">
              <thead>
                <tr>
                  <th>Column in the file</th>
                  <th>Field</th>
                </tr>
              </thead>
              <tbody>
                {preview.headers.map((h) => (
                  <tr key={h}>
                    <td>{h}</td>
                    <td>
                      <select
                        aria-label={`Field for ${h}`}
                        value={mapping[h] ?? ''}
                        onChange={(e) => {
                          const next = { ...mapping, [h]: e.target.value }
                          // A field takes one column: the one it came from goes back to Ignore.
                          for (const other of Object.keys(next)) if (other !== h && e.target.value && next[other] === e.target.value) next[other] = ''
                          setMapping(next)
                          void run(true, { mapping: next })
                        }}
                      >
                        <option value="">Ignore</option>
                        {preview.targets.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.label}
                            {t.required ? ' (needed for new records)' : ''}
                            {t.matchOnly ? ' (to find records)' : ''}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="import-options">
              <label>
                Rows that match an existing record
                <select
                  value={match}
                  onChange={(e) => {
                    const next = e.target.value as Match
                    setMatch(next)
                    void run(true, { match: next })
                  }}
                >
                  <option value="key">Update it, found by {keyName}</option>
                  <option value="sys_id">Update it, found by Sys ID (files exported from FlowDesk)</option>
                  <option value="none">Don’t look: every row is a new record</option>
                </select>
              </label>
              {isTickets && (
                <label className="check">
                  <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
                  Email people about these tickets, as if they were raised by hand
                </label>
              )}
            </div>

            <h2 className="form-title">What will happen</h2>
            <p role="status">
              {preview.rows.length} {preview.rows.length === 1 ? 'row' : 'rows'}: {countsText(preview.counts)}.
            </p>
            <div className="import-rows">
              <ListTable
                list="import-preview"
                columns={[
                  { key: 'row', label: 'Row', className: 'qty', render: (r) => r.row, sortValue: (r) => r.row },
                  { key: 'result', label: 'Result', render: (r) => ACTION_LABEL[r.action] },
                  { key: 'record', label: 'Record', render: (r) => r.ref ?? '' },
                  { key: 'note', label: 'Note', render: (r) => r.message ?? '' },
                ]}
                rows={preview.rows}
                rowKey={(r) => String(r.row)}
                rowClassName={(r) => (r.action === 'error' ? 'import-error' : undefined)}
              />
            </div>

            {counts && counts.failed > 0 && (
              <label className="check">
                <input type="checkbox" checked={skipErrors} onChange={(e) => setSkipErrors(e.target.checked)} />
                Skip the {counts.failed} {counts.failed === 1 ? 'row' : 'rows'} with errors and import the rest
              </label>
            )}
            <div className="actions">
              <button type="button" disabled={busy || blocked || writes === 0} onClick={() => run(false)}>
                {busy ? 'Working…' : writes === 0 ? 'Nothing to import' : `Import ${writes} ${writes === 1 ? 'row' : 'rows'}`}
              </button>
              <button type="button" className="secondary" disabled={busy} onClick={() => run(true)}>
                Check again
              </button>
            </div>
          </>
        )}

        {done && (
          <p role="status" className="import-done">
            Imported {done.filename}: {countsText(done.counts)}.
            {done.counts.failed > 0 && ' The rows with errors are listed in the history below.'}
          </p>
        )}
      </div>

      <h2 className="import-history-title">Recent imports</h2>
      {history === null ? (
        <Loading />
      ) : history.length === 0 ? (
        <p className="empty">No imports yet</p>
      ) : (
        <ListTable
          list="imports"
          columns={[
            { key: 'when', label: 'When', className: 'when', render: (h) => formatDate(h.createdAt), sortValue: (h) => h.createdAt },
            { key: 'table', label: 'Table', render: (h) => TABLES.find((t) => t.table === h.table)?.label ?? h.table },
            { key: 'file', label: 'File', render: (h) => h.filename || h.format.toUpperCase() },
            { key: 'by', label: 'By', render: (h) => h.actorName },
            {
              key: 'result',
              label: 'Result',
              text: (h) => countsText(h.counts),
              render: (h) => (
                <>
                  {countsText(h.counts)}
                  {h.errors.length > 0 && (
                    <details>
                      <summary>Errors</summary>
                      <ul>
                        {h.errors.map((e) => (
                          <li key={e.row}>
                            Row {e.row}: {e.message}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              ),
            },
          ]}
          rows={history}
          rowKey={(h) => h.id}
        />
      )}
      {tables.length === 0 && (
        <p className="muted">
          You can’t add to any table that imports from files. <Link to="/">Back to the dashboard</Link>
        </p>
      )}
    </section>
  )
}
